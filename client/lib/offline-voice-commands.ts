import { legacyCaptureDispatchAllowed } from "./capture-dispatch-policy";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { DurableQueueStore } from "./durable-queue-store";
import { requireProjectId } from "./project-guard";
import {
  transcribeVoiceCommand,
  interpretVoiceCommand,
  VoiceInterpretError,
} from "./voice-agent";
import { executeVoiceIntent } from "./voice-command-executor";
import { offlineTaskService } from "./offline-tasks";

/**
 * Durable queue for voice commands — fire-and-forget flow. Recording stops,
 * the raw audio is copied to durable storage, and a background processor
 * (when online) transcribes, interprets and creates the record
 * automatically under the command's original project, with a voice-origin
 * warning in the synced text so the architect verifies it later.
 *
 * Statuses:
 *   queued          — waiting to be processed (offline, or retrying later)
 *   processing      — currently being transcribed/interpreted/executed
 *   not_understood  — the AI could not interpret it (kept for manual
 *                     reprocessing or deletion; never auto-retried)
 *
 * Transient failures (network drop, 5xx…) keep the command queued with a
 * bounded auto-retry count; reconnect/manual retry revives exhausted ones.
 * Commands are only removed once the created record has been committed to
 * its offline queue.
 */

export type VoiceCommandStatus = "queued" | "processing" | "not_understood";

export interface PendingVoiceCommand {
  localId: string;
  projectId: string;
  projectName: string;
  audioUri: string;
  audioDuration: number;
  recordedAt: string;
  status: VoiceCommandStatus;
  retryCount: number;
  lastError?: string;
  transcript?: string;
  /** True once execution (record creation) has started — an interrupted
   * command with this flag must be reconciled, never blindly re-executed. */
  executionStarted?: boolean;
}

class OfflineVoiceCommandService {
  private commands: Map<string, PendingVoiceCommand> = new Map();
  private store = new DurableQueueStore<PendingVoiceCommand>(
    "ouvro_pending_voice_commands",
    "ouvro_voice_commands",
    "OfflineVoiceCommands",
  );
  private isInitialized = false;
  private isProcessing = false;
  private autoRetryTimer: ReturnType<typeof setInterval> | null = null;
  private netInfoUnsubscribe: (() => void) | null = null;

  private static AUTO_RETRY_INTERVAL = 120_000;
  private static MAX_AUTO_RETRIES = 20;

  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    try {
      const parsed = await this.store.load();
      parsed.forEach((cmd) => {
        // Migrate pre-status entries.
        if (!cmd.status) cmd.status = "queued";
        if (typeof cmd.retryCount !== "number") cmd.retryCount = 0;
        this.commands.set(cmd.localId, cmd);
      });
      // Reconcile commands interrupted mid-processing (app killed/crashed)
      // before anything else can touch them — never blindly re-execute.
      await this.reconcileInterrupted();
      await this.persist();
      this.isInitialized = true;

      this.netInfoUnsubscribe = NetInfo.addEventListener(
        (state: NetInfoState) => {
          if (
            state.isConnected &&
            this.getQueuedCount() > 0 &&
            !this.isProcessing
          ) {
            // Reconnect revives exhausted retries — a command must never be lost.
            this.reviveExhausted();
            this.persist()
              .then(() => {
                this.store.emit("stateChanged");
                return this.processAll();
              })
              .catch(() => {});
          }
        },
      );

      this.autoRetryTimer = setInterval(() => {
        if (this.getProcessableCount() > 0 && !this.isProcessing) {
          this.processAll().catch(() => {});
        }
      }, OfflineVoiceCommandService.AUTO_RETRY_INTERVAL);

      const netState = await NetInfo.fetch();
      if (netState.isConnected && this.getProcessableCount() > 0) {
        this.processAll().catch(() => {});
      }
    } catch (error) {
      console.error("[OfflineVoiceCommands] Initialization error:", error);
    }
  }

  /**
   * Startup reconciliation of commands left in "processing" by a crash or
   * app kill. If the created record already exists in a target offline
   * queue (matched by provenance), the hand-off is completed by removing
   * the source command. If execution had started but no record is found,
   * the command is parked for manual review — re-executing blindly could
   * duplicate a record that was created and already synced away.
   */
  private async reconcileInterrupted(): Promise<void> {
    // Any command with executionStarted may already have created its record
    // (whatever its status — e.g. a cleanup-pending one), and any command
    // left in "processing" was interrupted; both must be reconciled.
    const interrupted = Array.from(this.commands.values()).filter(
      (c) => c.status === "processing" || c.executionStarted,
    );
    if (interrupted.length === 0) return;

    const { offlineSnagService } = await import("./offline-snags");
    const { offlineNoteService } = await import("./offline-notes");
    await Promise.all([
      offlineTaskService.initialize(),
      offlineSnagService.initialize(),
      offlineNoteService.initialize(),
    ]);

    for (const cmd of interrupted) {
      const createdTask = offlineTaskService
        .getTasks()
        .find((t) => t.sourceVoiceCommandId === cmd.localId);
      const createdSnag = offlineSnagService
        .getCaptures()
        .find((s) => s.sourceVoiceCommandId === cmd.localId);
      const createdNote = offlineNoteService
        .getNotes()
        .find((n) => n.sourceVoiceCommandId === cmd.localId);

      if (createdTask || createdSnag || createdNote) {
        // Hand-off already committed — finish the cleanup transactionally:
        // the removal must be durably persisted BEFORE the audio file is
        // deleted, or a storage failure here would resurrect a command
        // whose media is gone on the next startup.
        const keepFile = createdTask?.audioUri === cmd.audioUri;
        this.commands.delete(cmd.localId);
        try {
          await this.persist({ strict: true });
        } catch {
          // Retain both metadata and media; the command stays parked
          // ("processing" + executionStarted) and the next startup retries
          // this same reconciliation.
          this.commands.set(cmd.localId, cmd);
          continue;
        }
        if (!keepFile) await this.store.deleteFile(cmd.audioUri);
      } else if (cmd.executionStarted) {
        // Execution had begun but no local record found: it may have been
        // created and already synced away. Park for manual review; keeping
        // executionStarted=true makes it permanently non-executable
        // (delete-only) — re-executing could duplicate a synced record.
        cmd.status = "not_understood";
        cmd.lastError =
          "Traitement interrompu — vérifiez si l'élément a déjà été créé, puis supprimez cette commande.";
      } else {
        // Interrupted before execution: safe to retry automatically.
        cmd.status = "queued";
      }
    }
  }

  destroy(): void {
    if (this.netInfoUnsubscribe) {
      this.netInfoUnsubscribe();
      this.netInfoUnsubscribe = null;
    }
    if (this.autoRetryTimer) {
      clearInterval(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }
    this.isInitialized = false;
  }

  subscribe(listener: (event: string, data?: unknown) => void): () => void {
    return this.store.subscribe(listener);
  }

  async isOnline(): Promise<boolean> {
    const state = await NetInfo.fetch();
    return state.isConnected === true;
  }

  async add(params: {
    projectId: string;
    projectName: string;
    audioUri: string;
    audioDuration: number;
  }): Promise<string> {
    const projectId = requireProjectId(params.projectId, "commande vocale");
    const localId = `voicecmd_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    const fileName =
      params.audioUri.split("/").pop() || `voicecmd_${Date.now()}.m4a`;
    // strict: a copy failure must throw — callers release the recorder file
    // right after add() succeeds, so persisting the original (soon-deleted)
    // URI would silently lose the recording.
    const durableUri = await this.store.copyToDurableStorage(
      params.audioUri,
      fileName,
      {
        strict: true,
      },
    );

    const cmd: PendingVoiceCommand = {
      localId,
      projectId,
      projectName: params.projectName,
      audioUri: durableUri,
      audioDuration: params.audioDuration,
      recordedAt: new Date().toISOString(),
      status: "queued",
      retryCount: 0,
    };
    this.commands.set(localId, cmd);
    try {
      // Strict persist: callers release the recorder file on success, so a
      // swallowed AsyncStorage failure here would silently lose the command.
      await this.persist({ strict: true });
    } catch (error) {
      this.commands.delete(localId);
      await this.store.deleteFile(durableUri);
      throw error;
    }
    this.store.emit("stateChanged");

    // Fire-and-forget: start background processing right away when online.
    this.processAll().catch(() => {});
    return localId;
  }

  /**
   * Atomically claims a queued command for manual processing so the
   * background worker skips it (and vice versa). Returns false if the
   * command is gone or already being processed.
   */
  async claimForManual(localId: string): Promise<boolean> {
    const cmd = this.commands.get(localId);
    // executionStarted means a record was already created from this command
    // (cleanup pending) — it must never be executable again.
    if (!cmd || cmd.status === "processing" || cmd.executionStarted)
      return false;
    const previousStatus = cmd.status;
    cmd.status = "processing";
    try {
      // Strict: the claim is what prevents duplicate execution across a
      // crash — an unpersisted claim must not report success.
      await this.persist({ strict: true });
    } catch {
      cmd.status = previousStatus;
      return false;
    }
    this.store.emit("stateChanged");
    return true;
  }

  /**
   * Durably marks that execution (record creation) is starting for a
   * claimed command. Must be awaited BEFORE creating the target record so
   * a crash in between is reconciled instead of re-executed. Throws if the
   * marker cannot be persisted.
   */
  async markExecutionStarted(localId: string): Promise<void> {
    const cmd = this.commands.get(localId);
    if (!cmd) throw new Error("Commande vocale introuvable.");
    cmd.executionStarted = true;
    await this.persist({ strict: true });
  }

  /**
   * Clears the pre-execution marker after a failed execution whose target
   * creation is known to have rolled back (strict adds delete their own
   * partial state before rethrowing), making the command retryable again.
   */
  async clearExecutionStarted(localId: string): Promise<void> {
    const cmd = this.commands.get(localId);
    if (!cmd || !cmd.executionStarted) return;
    cmd.executionStarted = false;
    await this.persist({ strict: true });
    this.store.emit("stateChanged");
  }

  /** Releases a manual claim without resolving the command (cancel/failure). */
  async releaseClaim(localId: string): Promise<void> {
    const cmd = this.commands.get(localId);
    if (!cmd || cmd.status !== "processing") return;
    if (cmd.executionStarted) {
      // A record may already exist for this command — it must stay
      // non-executable; startup reconciliation or the user resolves it.
      return;
    }
    cmd.status = "queued";
    await this.persist();
    this.store.emit("stateChanged");
  }

  async remove(localId: string, opts?: { keepFile?: boolean }): Promise<void> {
    const cmd = this.commands.get(localId);
    if (!cmd) return;
    // Persist the removal durably BEFORE deleting the audio file — the
    // reverse order could leave persisted metadata pointing at a deleted
    // file after a storage failure.
    this.commands.delete(localId);
    try {
      await this.persist({ strict: true });
    } catch (error) {
      this.commands.set(localId, cmd);
      throw error;
    }
    if (!opts?.keepFile) {
      await this.store.deleteFile(cmd.audioUri);
    }
    this.store.emit("stateChanged");
  }

  /**
   * User-initiated deletion: rechecks the status atomically right before
   * deleting the audio file, so a command the worker claimed between the UI
   * check and the confirmation tap is never removed under it.
   * Returns false when the command is currently being processed.
   */
  async removeIfNotProcessing(localId: string): Promise<boolean> {
    const cmd = this.commands.get(localId);
    if (!cmd) return true;
    if (cmd.status === "processing") return false;
    await this.remove(localId);
    return true;
  }

  /** Mark a command not understood (definitive 422 from a manual attempt). */
  async markNotUnderstood(localId: string, message?: string): Promise<void> {
    const cmd = this.commands.get(localId);
    if (!cmd) return;
    cmd.status = "not_understood";
    if (message) cmd.lastError = message;
    await this.persist();
    this.store.emit("stateChanged");
  }

  /** Manual retry from the queue: revive a not-understood/exhausted command. */
  async retryCommand(localId: string): Promise<void> {
    const cmd = this.commands.get(localId);
    if (!cmd || cmd.status === "processing" || cmd.executionStarted) return;
    cmd.status = "queued";
    cmd.retryCount = 0;
    cmd.lastError = undefined;
    await this.persist();
    this.store.emit("stateChanged");
    this.processAll().catch(() => {});
  }

  getCommands(): PendingVoiceCommand[] {
    return Array.from(this.commands.values()).sort(
      (a, b) =>
        new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
    );
  }

  getCommand(localId: string): PendingVoiceCommand | undefined {
    return this.commands.get(localId);
  }

  getCount(): number {
    return this.commands.size;
  }

  private getQueuedCount(): number {
    return Array.from(this.commands.values()).filter(
      (c) => c.status === "queued",
    ).length;
  }

  private getProcessableCount(): number {
    return Array.from(this.commands.values()).filter(
      (c) =>
        c.status === "queued" &&
        c.retryCount < OfflineVoiceCommandService.MAX_AUTO_RETRIES,
    ).length;
  }

  private reviveExhausted(): void {
    this.commands.forEach((cmd) => {
      if (cmd.status === "queued" && cmd.retryCount > 0) {
        cmd.retryCount = 0;
        cmd.lastError = undefined;
      }
    });
  }

  /**
   * Background processor: transcribe → interpret → auto-create the record
   * for every queued command, sequentially. Safe to call at any time.
   */
  async processAll(): Promise<void> {
    // Acquire the worker lock synchronously — BEFORE any await — so two
    // concurrent callers (startup + add(), reconnect, retry timer…) can
    // never both build a work list and execute the same command twice.
    if (this.isProcessing) return;
    this.isProcessing = true;
    try {
      if (!(await this.isOnline())) return;

      // Derive the work list only after acquisition.
      const processable = this.getCommands().filter(
        (c) =>
          c.status === "queued" &&
          !c.executionStarted &&
          c.retryCount < OfflineVoiceCommandService.MAX_AUTO_RETRIES,
      );
      if (processable.length === 0) return;

      this.store.emit("stateChanged");
      for (const cmd of processable) {
        // May have been removed/handled manually in the meantime.
        const current = this.commands.get(cmd.localId);
        if (!current || current.status !== "queued" || current.executionStarted)
          continue;
        await this.processOne(cmd);
      }
    } finally {
      this.isProcessing = false;
      this.store.emit("stateChanged");
    }
  }

  getIsProcessing(): boolean {
    return this.isProcessing;
  }

  private async processOne(cmd: PendingVoiceCommand): Promise<void> {
    if (!(await legacyCaptureDispatchAllowed())) return;
    cmd.status = "processing";
    try {
      // Strict: the persisted "processing" state is what startup
      // reconciliation relies on — without it a crash mid-execution could
      // blindly re-execute and duplicate the record.
      await this.persist({ strict: true });
    } catch (error) {
      cmd.status = "queued";
      cmd.retryCount += 1;
      cmd.lastError = "Stockage local indisponible";
      return;
    }
    this.store.emit("stateChanged");

    try {
      const transcript =
        cmd.transcript ||
        (await transcribeVoiceCommand(cmd.audioUri, cmd.projectId));
      if (!transcript) {
        cmd.status = "not_understood";
        cmd.lastError = "Aucun texte détecté dans l'enregistrement.";
        await this.persist();
        this.store.emit("stateChanged");
        return;
      }
      // Keep the transcript so a transient failure later doesn't re-pay
      // transcription, and so the queue can show what was heard.
      cmd.transcript = transcript;

      const intent = await interpretVoiceCommand(
        transcript,
        cmd.projectName,
        cmd.projectId,
      );

      // Durably mark that execution begins: if the app dies between record
      // creation and source removal, reconciliation must not re-execute.
      cmd.executionStarted = true;
      await this.persist({ strict: true });

      const { createdTaskLocalId } = await executeVoiceIntent({
        intent,
        transcript,
        title: intent.title,
        description: intent.description,
        projectId: cmd.projectId,
        projectName: cmd.projectName,
        audio: { uri: cmd.audioUri, duration: cmd.audioDuration },
        markVoiceOrigin: true,
        sourceVoiceCommandId: cmd.localId,
      });

      // Committed — drop the queued entry. The task path copies the audio
      // leniently: if the created task still points at our file (copy
      // failed), the file must be kept alive for the task.
      let taskStillUsesSourceFile = false;
      if (intent.action === "task" && createdTaskLocalId) {
        const createdTask = offlineTaskService.getTask(createdTaskLocalId);
        taskStillUsesSourceFile = createdTask?.audioUri === cmd.audioUri;
      }
      try {
        await this.remove(cmd.localId, { keepFile: taskStillUsesSourceFile });
      } catch {
        // Record committed but the source removal could not persist. Keep
        // executionStarted=true and park the command so it is never
        // re-executed; startup reconciliation (provenance match) or the
        // user can clean it up.
        cmd.status = "not_understood";
        cmd.lastError =
          "Élément créé, mais la commande n'a pas pu être retirée de la file — supprimez-la manuellement.";
        await this.persist();
        this.store.emit("stateChanged");
      }
    } catch (error) {
      if (error instanceof VoiceInterpretError && error.notUnderstood) {
        // Definitive: the AI cannot interpret this recording. Keep it for
        // manual handling — never auto-retried, never silently dropped.
        cmd.status = "not_understood";
        cmd.lastError = error.message;
        cmd.executionStarted = false;
      } else {
        // Transient (network, 5xx, execution hiccup): stay queued, bounded
        // auto-retry; reconnect or manual retry revives exhausted commands.
        // Target queue adds are strict/rolled-back, so a failure here means
        // no record was created — safe to clear the execution flag.
        cmd.status = "queued";
        cmd.retryCount += 1;
        cmd.lastError =
          error instanceof Error ? error.message : "Erreur inconnue";
        cmd.executionStarted = false;
      }
      await this.persist();
      this.store.emit("stateChanged");
    }
  }

  private async persist(opts?: { strict?: boolean }): Promise<void> {
    await this.store.save(Array.from(this.commands.values()), opts);
  }
}

export const offlineVoiceCommandService = new OfflineVoiceCommandService();
