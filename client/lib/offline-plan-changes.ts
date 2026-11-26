import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { DurableQueueStore } from "./durable-queue-store";
import { requireProjectId } from "./project-guard";
import { getApiUrl } from "./query-client";
import { legacyCaptureDispatchAllowed } from "./capture-dispatch-policy";
import { uploadLocalMedia } from "./upload-local-media";
import { clientVersionHeaders } from "./client-version";
import {
  PLAN_CHANGE_MAX_PHOTOS,
  normalizePlanChangeMime,
  planChangeExtension,
  validatePlanChangeContent,
  validatePlanChangePhoto,
  type PlanChangePayload,
  type PlanChangeSubmitSuccess,
} from "../../shared/plan-change";

/**
 * Offline FIFO queue for "Modification de plan" captures. Each capture keeps
 * one localId for its whole life; every retry resends that same localId so
 * ARCHIDOC can answer duplicate:true instead of creating a second record.
 */

export type PlanChangeSyncState =
  | "pending"
  | "uploading"
  | "sending"
  | "complete"
  | "failed";

export type PendingPlanChangePhoto = {
  localUri: string;
  fileName: string;
  mimeType: string;
  fileSize?: number;
  objectPath?: string;
  uploaded: boolean;
};

export type PendingPlanChange = {
  localId: string;
  projectId: string;
  projectName: string;
  title?: string;
  description?: string;
  room?: string;
  photos: PendingPlanChangePhoto[];
  capturedAt: string;
  capturedBy: string;
  syncState: PlanChangeSyncState;
  createdAt: string;
  modifiedAt: string;
  retryCount: number;
  lastSyncAttempt?: string;
  lastSyncError?: string;
  errorCode?: string;
  remoteId?: string;
  reference?: string;
  duplicate?: boolean;
  syncCompletedAt?: string;
};

export type AddPlanChangeParams = {
  projectId: string;
  projectName: string;
  title?: string;
  description?: string;
  room?: string;
  photos?: {
    uri: string;
    mimeType: string;
    fileName?: string;
    fileSize?: number;
  }[];
  capturedBy?: string;
};

export class PlanChangeError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code?: string,
    public readonly missingObjectPaths: string[] = [],
  ) {
    super(message);
    this.name = "PlanChangeError";
  }

  /** 400/401/404 need a person; everything else stays queued. */
  get isPermanent(): boolean {
    return [400, 401, 403, 404].includes(this.httpStatus);
  }
}

export function planChangeErrorMessage(err: unknown): string {
  if (!(err instanceof PlanChangeError))
    return err instanceof Error
      ? `${err.message} — nouvel essai automatique.`
      : "Échec de l'envoi — nouvel essai automatique.";
  if (err.httpStatus === 400) return `Refusé par ARCHIDOC : ${err.message}`;
  if (err.httpStatus === 401 || err.httpStatus === 403)
    return "Clé API OUVRO refusée ou absente côté ARCHIDOC (401). Contactez l'administrateur.";
  if (err.httpStatus === 404) return "Ce projet n'existe plus dans ARCHIDOC.";
  if (err.code === "PHOTO_NOT_FOUND")
    return "ARCHIDOC n'a pas trouvé une photo — elle sera renvoyée.";
  if (err.code === "ENDPOINT_NOT_LIVE") return err.message;
  if (err.code === "MISSING_API_KEY")
    return "Configuration serveur manquante (clé API). Nouvel essai automatique.";
  return "Serveur ARCHIDOC indisponible — la capture reste en file et sera renvoyée.";
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return ((await response.json().catch(() => ({}))) ?? {}) as Record<
    string,
    unknown
  >;
}

async function requestPlanChangeUploadUrl(
  name: string,
  contentType: string,
  size: number,
): Promise<{ uploadURL: string; objectPath: string }> {
  const response = await fetch(
    new URL("/api/uploads/request-url", getApiUrl()).toString(),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...clientVersionHeaders(),
      },
      credentials: "include",
      body: JSON.stringify({ name, size, contentType }),
    },
  );
  const data = await readJson(response);
  if (!response.ok) {
    throw new PlanChangeError(
      typeof data.error === "string"
        ? data.error
        : `Upload URL request failed (${response.status})`,
      response.status,
      typeof data.code === "string" ? data.code : undefined,
    );
  }
  if (typeof data.uploadURL !== "string" || typeof data.objectPath !== "string")
    throw new PlanChangeError("Upload URL response incomplete", 502);
  return { uploadURL: data.uploadURL, objectPath: data.objectPath };
}

async function submitPlanChange(
  payload: PlanChangePayload,
): Promise<PlanChangeSubmitSuccess> {
  const response = await fetch(
    new URL("/api/plan-changes/submit", getApiUrl()).toString(),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...clientVersionHeaders(),
      },
      credentials: "include",
      body: JSON.stringify(payload),
    },
  );
  const data = (await readJson(response)) as {
    success?: boolean;
    error?: string;
    code?: string;
    missingObjectPaths?: string[];
  };
  if (!response.ok || data.success !== true) {
    throw new PlanChangeError(
      data.error || `Plan change submit failed (${response.status})`,
      response.ok ? 502 : response.status,
      data.code,
      Array.isArray(data.missingObjectPaths) ? data.missingObjectPaths : [],
    );
  }
  return data as unknown as PlanChangeSubmitSuccess;
}

type Listener = (event: string, data?: unknown) => void;

export class OfflinePlanChangeService {
  private captures = new Map<string, PendingPlanChange>();
  private store = new DurableQueueStore<PendingPlanChange>(
    "ouvro_pending_plan_changes",
    "ouvro_plan_changes",
    "OfflinePlanChanges",
  );
  private isInitialized = false;
  private isSyncing = false;
  private resyncRequested = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private netUnsubscribe: (() => void) | null = null;

  static RETRY_INTERVAL = 60_000;

  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    this.isInitialized = true;
    for (const capture of await this.store.load()) {
      if (capture.syncState === "uploading" || capture.syncState === "sending")
        capture.syncState = "pending";
      this.captures.set(capture.localId, capture);
    }
    this.emit("stateChanged");
    this.netUnsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
      if (state.isConnected) this.syncAllPending().catch(() => {});
    });
    this.timer = setInterval(() => {
      this.syncAllPending().catch(() => {});
    }, OfflinePlanChangeService.RETRY_INTERVAL);
    this.syncAllPending().catch(() => {});
  }

  destroy(): void {
    this.netUnsubscribe?.();
    this.netUnsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.isInitialized = false;
  }

  subscribe(listener: Listener): () => void {
    return this.store.subscribe(listener);
  }

  private emit(event: string, data?: unknown): void {
    this.store.emit(event, data);
  }

  private async persist(opts?: { strict?: boolean }): Promise<void> {
    await this.store.save(Array.from(this.captures.values()), opts);
  }

  async addCapture(params: AddPlanChangeParams): Promise<string> {
    const projectId = requireProjectId(
      params.projectId,
      "modification de plan",
    );
    const inputPhotos = params.photos ?? [];
    const title = params.title?.trim() || undefined;
    const description = params.description?.trim() || undefined;
    const contentError = validatePlanChangeContent({
      title,
      description,
      photoCount: inputPhotos.length,
    });
    if (contentError) throw new Error(contentError);
    if (inputPhotos.length > PLAN_CHANGE_MAX_PHOTOS)
      throw new Error(`${PLAN_CHANGE_MAX_PHOTOS} photos maximum.`);

    const localId = `pc_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    const now = new Date().toISOString();
    const photos: PendingPlanChangePhoto[] = [];
    const copied: string[] = [];
    try {
      for (const [index, photo] of inputPhotos.entries()) {
        const mimeType = normalizePlanChangeMime(
          photo.mimeType,
          photo.fileName,
        );
        const photoError = validatePlanChangePhoto(mimeType, photo.fileSize);
        if (photoError || !mimeType)
          throw new Error(photoError ?? "Photo invalide");
        const fileName =
          photo.fileName?.trim() ||
          `plan-change-${index + 1}.${planChangeExtension(mimeType)}`;
        // Native: the photo must survive app restarts, so a failed copy is fatal.
        const localUri =
          Platform.OS === "web"
            ? photo.uri
            : await this.store.copyToDurableStorage(photo.uri, fileName, {
                strict: true,
              });
        if (localUri !== photo.uri) copied.push(localUri);
        let fileSize = photo.fileSize;
        if (Platform.OS !== "web") {
          const info = await FileSystem.getInfoAsync(localUri);
          if (info.exists && !info.isDirectory) fileSize = info.size;
        }
        const sizeError = validatePlanChangePhoto(mimeType, fileSize);
        if (sizeError) throw new Error(sizeError);
        photos.push({
          localUri,
          fileName,
          mimeType,
          fileSize,
          uploaded: false,
        });
      }
    } catch (error) {
      for (const uri of copied) await this.store.deleteFile(uri);
      throw error;
    }

    const capture: PendingPlanChange = {
      localId,
      projectId,
      projectName: params.projectName,
      title,
      description,
      room: params.room?.trim() || undefined,
      photos,
      capturedAt: now,
      capturedBy: params.capturedBy || "OUVRO Field User",
      syncState: "pending",
      createdAt: now,
      modifiedAt: now,
      retryCount: 0,
    };
    this.captures.set(localId, capture);
    try {
      await this.persist({ strict: true });
    } catch (error) {
      this.captures.delete(localId);
      for (const uri of copied) await this.store.deleteFile(uri);
      throw error;
    }
    this.emit("captureAdded", { localId });
    this.emit("stateChanged");
    this.syncAllPending().catch(() => {});
    return localId;
  }

  getCaptures(projectId?: string): PendingPlanChange[] {
    return Array.from(this.captures.values())
      .filter((c) => !projectId || c.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getCapture(localId: string): PendingPlanChange | undefined {
    return this.captures.get(localId);
  }

  getPendingCount(): number {
    return Array.from(this.captures.values()).filter(
      (c) => c.syncState !== "complete",
    ).length;
  }

  /** Manual retry after a permanent failure: same localId, never a new record. */
  async retryCapture(localId: string): Promise<void> {
    const capture = this.captures.get(localId);
    if (!capture || capture.syncState !== "failed") return;
    capture.syncState = "pending";
    capture.lastSyncError = undefined;
    capture.errorCode = undefined;
    capture.modifiedAt = new Date().toISOString();
    await this.persist();
    this.emit("stateChanged");
    this.syncAllPending().catch(() => {});
  }

  async removeCapture(localId: string): Promise<void> {
    const capture = this.captures.get(localId);
    if (!capture) return;
    for (const p of capture.photos) await this.store.deleteFile(p.localUri);
    this.captures.delete(localId);
    await this.persist();
    this.emit("stateChanged");
  }

  private async uploadPhoto(
    capture: PendingPlanChange,
    photo: PendingPlanChangePhoto,
  ): Promise<void> {
    let size = photo.fileSize ?? 0;
    try {
      const info = await FileSystem.getInfoAsync(photo.localUri);
      if (info.exists && !info.isDirectory) size = info.size;
      else if (!info.exists)
        throw new PlanChangeError("Photo introuvable sur l'appareil", 400);
    } catch (error) {
      if (error instanceof PlanChangeError) throw error;
    }
    const { uploadURL, objectPath } = await requestPlanChangeUploadUrl(
      photo.fileName,
      photo.mimeType,
      size,
    );
    await uploadLocalMedia(uploadURL, photo.localUri, photo.mimeType);
    photo.objectPath = objectPath;
    photo.uploaded = true;
    capture.modifiedAt = new Date().toISOString();
    await this.persist();
  }

  private async uploadAndSend(
    capture: PendingPlanChange,
  ): Promise<PlanChangeSubmitSuccess> {
    capture.syncState = "uploading";
    await this.persist();
    this.emit("stateChanged");
    for (const photo of capture.photos)
      if (!photo.uploaded || !photo.objectPath)
        await this.uploadPhoto(capture, photo);

    capture.syncState = "sending";
    await this.persist();
    this.emit("stateChanged");
    return submitPlanChange({
      localId: capture.localId,
      projectId: capture.projectId,
      ...(capture.title ? { title: capture.title } : {}),
      ...(capture.description ? { description: capture.description } : {}),
      photos: capture.photos.map((p) => ({
        objectPath: p.objectPath as string,
        fileName: p.fileName,
        mimeType: p.mimeType,
      })),
      ...(capture.room ? { room: capture.room } : {}),
      capturedAt: capture.capturedAt,
      capturedBy: capture.capturedBy,
    });
  }

  private markPhotosForReupload(
    capture: PendingPlanChange,
    missing: string[],
  ): void {
    const matched = capture.photos.filter(
      (p) => p.objectPath && missing.includes(p.objectPath),
    );
    // If ARCHIDOC did not say which photo, re-upload them all.
    for (const p of matched.length ? matched : capture.photos) {
      p.uploaded = false;
      p.objectPath = undefined;
    }
  }

  /** Returns true when the capture left the pending state (sent or failed). */
  private async syncCapture(capture: PendingPlanChange): Promise<boolean> {
    capture.lastSyncAttempt = new Date().toISOString();
    try {
      let result: PlanChangeSubmitSuccess;
      try {
        result = await this.uploadAndSend(capture);
      } catch (error) {
        if (
          !(error instanceof PlanChangeError) ||
          error.code !== "PHOTO_NOT_FOUND"
        )
          throw error;
        this.markPhotosForReupload(capture, error.missingObjectPaths);
        result = await this.uploadAndSend(capture);
      }
      capture.syncState = "complete";
      capture.remoteId = result.id;
      capture.reference = result.reference;
      capture.duplicate = result.duplicate === true;
      capture.lastSyncError = undefined;
      capture.errorCode = undefined;
      capture.syncCompletedAt = new Date().toISOString();
      capture.modifiedAt = capture.syncCompletedAt;
      await this.persist();
      this.emit("captureSynced", { localId: capture.localId });
      this.emit("stateChanged");
      return true;
    } catch (error) {
      const permanent = error instanceof PlanChangeError && error.isPermanent;
      if (error instanceof PlanChangeError && error.code === "PHOTO_NOT_FOUND")
        this.markPhotosForReupload(capture, error.missingObjectPaths);
      capture.syncState = permanent ? "failed" : "pending";
      capture.retryCount += 1;
      capture.lastSyncError = planChangeErrorMessage(error);
      capture.errorCode =
        error instanceof PlanChangeError
          ? (error.code ?? String(error.httpStatus))
          : "NETWORK";
      capture.modifiedAt = new Date().toISOString();
      await this.persist();
      this.emit(permanent ? "captureFailed" : "captureUpdated", {
        localId: capture.localId,
      });
      this.emit("stateChanged");
      return permanent;
    }
  }

  /**
   * Sends oldest first. A transient failure stops the run so later captures
   * never overtake an earlier one; permanent failures wait for a person.
   */
  async syncAllPending(): Promise<void> {
    if (this.isSyncing) {
      this.resyncRequested = true;
      return;
    }
    this.isSyncing = true;
    try {
      do {
        this.resyncRequested = false;
        if (!(await legacyCaptureDispatchAllowed())) return;
        const queue = Array.from(this.captures.values())
          .filter((c) => c.syncState === "pending")
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        for (const capture of queue) {
          if (!(await this.syncCapture(capture))) return;
        }
      } while (this.resyncRequested);
    } finally {
      this.isSyncing = false;
      this.emit("stateChanged");
    }
  }
}

export const offlinePlanChangeService = new OfflinePlanChangeService();
