import NetInfo from "@react-native-community/netinfo";
import { DurableQueueStore } from "./durable-queue-store";
import { requireProjectId } from "./project-guard";

/**
 * Holding queue for voice commands recorded while OFFLINE. The raw audio is
 * copied to durable storage; when connectivity returns the user reopens the
 * voice screen, the command is transcribed + interpreted, and — after the
 * usual confirmation card — executed through the normal offline queues.
 *
 * Nothing here auto-executes: interpretation always ends in a user
 * confirmation, so this queue only stores raw recordings.
 */

export interface PendingVoiceCommand {
  localId: string;
  projectId: string;
  projectName: string;
  audioUri: string;
  audioDuration: number;
  recordedAt: string;
}

class OfflineVoiceCommandService {
  private commands: Map<string, PendingVoiceCommand> = new Map();
  private store = new DurableQueueStore<PendingVoiceCommand>(
    "ouvro_pending_voice_commands",
    "ouvro_voice_commands",
    "OfflineVoiceCommands"
  );
  private isInitialized = false;

  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    try {
      const parsed = await this.store.load();
      parsed.forEach((cmd) => this.commands.set(cmd.localId, cmd));
      this.isInitialized = true;
    } catch (error) {
      console.error("[OfflineVoiceCommands] Initialization error:", error);
    }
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
    const fileName = params.audioUri.split("/").pop() || `voicecmd_${Date.now()}.m4a`;
    // strict: a copy failure must throw — callers release the recorder file
    // right after add() succeeds, so persisting the original (soon-deleted)
    // URI would silently lose the recording.
    const durableUri = await this.store.copyToDurableStorage(params.audioUri, fileName, {
      strict: true,
    });

    const cmd: PendingVoiceCommand = {
      localId,
      projectId,
      projectName: params.projectName,
      audioUri: durableUri,
      audioDuration: params.audioDuration,
      recordedAt: new Date().toISOString(),
    };
    this.commands.set(localId, cmd);
    await this.persist();
    this.store.emit("stateChanged");
    return localId;
  }

  async remove(localId: string, opts?: { keepFile?: boolean }): Promise<void> {
    const cmd = this.commands.get(localId);
    if (cmd && !opts?.keepFile) {
      await this.store.deleteFile(cmd.audioUri);
    }
    this.commands.delete(localId);
    await this.persist();
    this.store.emit("stateChanged");
  }

  getCommands(): PendingVoiceCommand[] {
    return Array.from(this.commands.values()).sort(
      (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
    );
  }

  getCount(): number {
    return this.commands.size;
  }

  private async persist(): Promise<void> {
    await this.store.save(Array.from(this.commands.values()));
  }
}

export const offlineVoiceCommandService = new OfflineVoiceCommandService();
