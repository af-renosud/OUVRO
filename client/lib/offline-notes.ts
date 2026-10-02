import { legacyCaptureDispatchAllowed } from "./capture-dispatch-policy";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { DurableQueueStore } from "./durable-queue-store";
import {
  requireProjectId,
  applyProjectAssignment,
  type ProjectAssignment,
} from "./project-guard";
import { getApiUrl } from "./query-client";
import type {
  NoteSyncPayload,
  NoteSyncSuccessResponse,
  NoteSyncErrorResponse,
} from "../../shared/voice-intent-types";

/**
 * Offline queue for "Notes du projet". Text-only records that sync to
 * ARCHIDOC's (new) project-notes intake through the BFF.
 *
 * Distinct state: "waiting_endpoint" — the ARCHIDOC-side route is not
 * deployed yet (server answers 503 ENDPOINT_NOT_LIVE). Waiting notes are
 * retried on the auto-retry timer but never count toward retry exhaustion
 * and never surface as failures.
 */

export type NoteSyncState =
  | "pending"
  | "uploading"
  | "waiting_endpoint"
  | "complete"
  | "failed";

export interface OfflineNote {
  localId: string;
  projectId: string;
  projectName: string;
  content: string;
  createdBy: string;
  syncState: NoteSyncState;
  remoteNoteId?: string;
  createdAt: string;
  modifiedAt: string;
  lastSyncAttempt?: string;
  lastSyncError?: string;
  syncCompletedAt?: string;
  retryCount: number;
  /** Provenance: local id of the voice command this note was created from
   * (never synced to ARCHIDOC) — lets the voice queue reconcile interrupted
   * hand-offs without duplicating records. */
  sourceVoiceCommandId?: string;
}

type NoteEventType = "stateChanged" | "noteAdded" | "noteSynced" | "noteFailed";
type NoteEventListener = (event: NoteEventType, data?: unknown) => void;

class OfflineNoteService {
  private notes: Map<string, OfflineNote> = new Map();
  private store = new DurableQueueStore<OfflineNote>(
    "ouvro_pending_notes",
    "ouvro_notes",
    "OfflineNotes",
  );
  private isInitialized = false;
  private isSyncing = false;
  private autoRetryTimer: ReturnType<typeof setInterval> | null = null;
  private netInfoUnsubscribe: (() => void) | null = null;

  private static AUTO_RETRY_INTERVAL = 120_000;
  private static MAX_AUTO_RETRIES = 20;

  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    try {
      const parsed = await this.store.load();
      parsed.forEach((note) => {
        if (note.syncState === "uploading") {
          note.syncState = "pending";
          note.lastSyncError = "Envoi interrompu — nouvelle tentative";
        }
        this.notes.set(note.localId, note);
      });
      this.isInitialized = true;
      if (__DEV__)
        console.log(
          "[OfflineNotes] Initialized with",
          this.notes.size,
          "notes",
        );

      this.netInfoUnsubscribe = NetInfo.addEventListener(
        (state: NetInfoState) => {
          if (
            state.isConnected &&
            this.getSyncableCount() > 0 &&
            !this.isSyncing
          ) {
            this.reviveIncomplete();
            this.persist()
              .then(() => {
                this.emit("stateChanged");
                return this.syncAllPending();
              })
              .catch(() => {});
          }
        },
      );

      this.autoRetryTimer = setInterval(() => {
        if (this.getSyncableCount() > 0 && !this.isSyncing) {
          this.syncAllPending().catch(() => {});
        }
      }, OfflineNoteService.AUTO_RETRY_INTERVAL);

      const netState = await NetInfo.fetch();
      if (netState.isConnected && this.getSyncableCount() > 0) {
        this.syncAllPending().catch(() => {});
      }
    } catch (error) {
      console.error("[OfflineNotes] Initialization error:", error);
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

  subscribe(listener: NoteEventListener): () => void {
    return this.store.subscribe(
      listener as (event: string, data?: unknown) => void,
    );
  }

  private emit(event: NoteEventType, data?: unknown): void {
    this.store.emit(event, data);
  }

  private async persist(opts?: { strict?: boolean }): Promise<void> {
    await this.store.save(Array.from(this.notes.values()), opts);
  }

  async addNote(params: {
    projectId: string;
    projectName: string;
    content: string;
    createdBy?: string;
    sourceVoiceCommandId?: string;
  }): Promise<string> {
    const projectId = requireProjectId(params.projectId, "note de projet");
    const content = params.content.trim();
    if (!content) {
      throw new Error("Le contenu de la note est vide.");
    }
    const localId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    const now = new Date().toISOString();

    const note: OfflineNote = {
      localId,
      projectId,
      projectName: params.projectName,
      content,
      createdBy: params.createdBy || "OUVRO Field User",
      syncState: "pending",
      createdAt: now,
      modifiedAt: now,
      retryCount: 0,
      sourceVoiceCommandId: params.sourceVoiceCommandId,
    };

    this.notes.set(localId, note);
    try {
      // Strict: callers (e.g. voice hand-off) must know the record is durable.
      await this.persist({ strict: true });
    } catch (error) {
      this.notes.delete(localId);
      throw error;
    }
    this.emit("noteAdded", { localId });
    this.emit("stateChanged");

    this.syncAllPending().catch(() => {});
    return localId;
  }

  async removeNote(localId: string): Promise<void> {
    this.notes.delete(localId);
    await this.persist();
    this.emit("stateChanged");
  }

  /** Repair path: assign a project to a note stuck without one. */
  async assignProject(
    localId: string,
    assignment: ProjectAssignment,
  ): Promise<void> {
    const note = this.notes.get(localId);
    if (!note) return;
    applyProjectAssignment(note, assignment, new Date().toISOString());
    await this.persist();
    this.emit("stateChanged");
  }

  async retryNote(localId: string): Promise<void> {
    const note = this.notes.get(localId);
    if (!note) return;
    note.syncState = "pending";
    note.retryCount = 0;
    note.lastSyncError = undefined;
    note.modifiedAt = new Date().toISOString();
    await this.persist();
    this.emit("stateChanged");
    this.syncAllPending().catch(() => {});
  }

  private reviveIncomplete(): void {
    this.notes.forEach((note) => {
      // waiting_endpoint notes are already retried by syncAllPending and
      // must keep their protected state.
      if (
        note.syncState === "complete" ||
        note.syncState === "uploading" ||
        note.syncState === "waiting_endpoint"
      )
        return;
      note.syncState = "pending";
      note.retryCount = 0;
      note.lastSyncError = undefined;
      note.modifiedAt = new Date().toISOString();
    });
  }

  async retryAllFailed(): Promise<void> {
    this.reviveIncomplete();
    await this.persist();
    this.emit("stateChanged");
    this.syncAllPending().catch(() => {});
  }

  async clearCompleted(): Promise<void> {
    const completed: string[] = [];
    this.notes.forEach((n, id) => {
      if (n.syncState === "complete") completed.push(id);
    });
    for (const id of completed) {
      this.notes.delete(id);
    }
    await this.persist();
    this.emit("stateChanged");
  }

  getNotes(): OfflineNote[] {
    return Array.from(this.notes.values()).sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  getPendingCount(): number {
    return Array.from(this.notes.values()).filter(
      (n) => n.syncState !== "complete",
    ).length;
  }

  /** Notes eligible for a sync attempt (pending under retry cap, or waiting on ARCHIDOC). */
  private getSyncableCount(): number {
    return Array.from(this.notes.values()).filter(
      (n) =>
        (n.syncState === "pending" &&
          n.retryCount < OfflineNoteService.MAX_AUTO_RETRIES) ||
        n.syncState === "waiting_endpoint",
    ).length;
  }

  getIsSyncing(): boolean {
    return this.isSyncing;
  }

  private async syncNote(localId: string): Promise<void> {
    if (!(await legacyCaptureDispatchAllowed())) return;
    const note = this.notes.get(localId);
    if (!note) return;
    if (note.syncState !== "pending" && note.syncState !== "waiting_endpoint")
      return;

    // A note waiting on the ARCHIDOC endpoint must never drift toward retry
    // exhaustion or failure because of transient errors: on any
    // non-definitive outcome it returns to waiting_endpoint untouched.
    const wasWaiting = note.syncState === "waiting_endpoint";
    note.syncState = "uploading";
    note.lastSyncAttempt = new Date().toISOString();
    note.modifiedAt = new Date().toISOString();
    await this.persist();
    this.emit("stateChanged");

    try {
      const baseUrl = getApiUrl();
      const url = new URL("/api/notes/sync", baseUrl);
      const payload: NoteSyncPayload = {
        localId: note.localId,
        projectId: note.projectId,
        projectName: note.projectName,
        content: note.content,
        createdAt: note.createdAt,
        createdBy: note.createdBy,
      };

      const res = await fetch(url.href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
      });

      if (res.ok) {
        const data = (await res.json()) as NoteSyncSuccessResponse;
        note.syncState = "complete";
        note.remoteNoteId = data.archidocNoteId;
        note.syncCompletedAt = new Date().toISOString();
        note.modifiedAt = new Date().toISOString();
        await this.persist();
        this.emit("noteSynced", { localId });
        this.emit("stateChanged");
        return;
      }

      let errData: NoteSyncErrorResponse | undefined;
      try {
        errData = (await res.json()) as NoteSyncErrorResponse;
      } catch {}

      if (errData?.code === "ENDPOINT_NOT_LIVE") {
        // ARCHIDOC has not deployed the notes intake yet — wait, don't fail.
        note.syncState = "waiting_endpoint";
        note.lastSyncError =
          "En attente d'ARCHIDOC (Notes du projet pas encore activées)";
        note.modifiedAt = new Date().toISOString();
        await this.persist();
        this.emit("stateChanged");
        return;
      }

      if (res.status === 400) {
        // Definitive payload rejection — failed even from waiting state.
        note.syncState = "failed";
        note.lastSyncError = errData?.error || "Données invalides";
      } else if (wasWaiting) {
        note.syncState = "waiting_endpoint";
        note.lastSyncError =
          "En attente d'ARCHIDOC (Notes du projet pas encore activées)";
      } else {
        note.syncState = "pending";
        note.retryCount += 1;
        note.lastSyncError = errData?.error || `Erreur serveur (${res.status})`;
      }
      note.modifiedAt = new Date().toISOString();
      await this.persist();
      if (note.syncState === "failed")
        this.emit("noteFailed", { localId, error: note.lastSyncError });
      this.emit("stateChanged");
    } catch (error: unknown) {
      if (wasWaiting) {
        note.syncState = "waiting_endpoint";
      } else {
        note.syncState = "pending";
        note.retryCount += 1;
      }
      note.lastSyncError =
        error instanceof Error ? error.message : "Erreur réseau";
      note.modifiedAt = new Date().toISOString();
      await this.persist();
      this.emit("stateChanged");
    }
  }

  async syncAllPending(): Promise<void> {
    if (this.isSyncing) return;
    const syncable = Array.from(this.notes.values()).filter(
      (n) =>
        (n.syncState === "pending" &&
          n.retryCount < OfflineNoteService.MAX_AUTO_RETRIES) ||
        n.syncState === "waiting_endpoint",
    );
    if (syncable.length === 0) return;

    this.isSyncing = true;
    this.emit("stateChanged");
    try {
      for (const n of syncable) {
        await this.syncNote(n.localId);
      }
    } finally {
      this.isSyncing = false;
      this.emit("stateChanged");
    }
  }
}

export const offlineNoteService = new OfflineNoteService();
