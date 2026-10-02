import { legacyCaptureDispatchAllowed } from "./capture-dispatch-policy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import * as FileSystem from "expo-file-system/legacy";
import { apiRequest, getApiUrl } from "./query-client";
import { DurableQueueStore } from "./durable-queue-store";
import {
  requireProjectId,
  applyProjectAssignment,
  type ProjectAssignment,
} from "./project-guard";

const STORAGE_KEYS = {
  PENDING_OBSERVATIONS: "ouvro_pending_observations",
  SYNC_SETTINGS: "ouvro_sync_settings",
};

export type MediaSyncState = "pending" | "uploading" | "complete" | "failed";

export interface OfflineMedia {
  id: string;
  type: "photo" | "video" | "audio";
  localUri: string;
  fileName: string;
  contentType: string;
  fileSize?: number;
  syncState: MediaSyncState;
  uploadProgress: number;
  retryCount: number;
  lastError?: string;
  remoteUrl?: string;
}

export type ObservationSyncState =
  | "pending"
  | "uploading_metadata"
  | "uploading_media"
  | "partial"
  | "complete"
  | "failed";

export interface OfflineObservation {
  localId: string;
  projectId: string;
  archidocProjectId: string;
  projectName: string;
  title: string;
  description?: string;
  transcription?: string;
  translatedText?: string;
  contractorName?: string;
  contractorEmail?: string;
  media: OfflineMedia[];
  syncState: ObservationSyncState;
  remoteObservationId?: number;
  createdAt: string;
  modifiedAt: string;
  lastSyncAttempt?: string;
  lastSyncError?: string;
  syncCompletedAt?: string;
  retryCount: number;
  totalMediaSize: number;
  uploadedMediaSize: number;
}

export interface SyncSettings {
  wifiOnly: boolean;
  autoSync: boolean;
  maxRetries: number;
  retryDelayMs: number;
}

export interface SyncProgress {
  isActive: boolean;
  currentObservationId?: string;
  currentMediaId?: string;
  overallProgress: number;
  currentFileProgress: number;
  filesUploaded: number;
  filesTotal: number;
  bytesUploaded: number;
  bytesTotal: number;
}

type SyncEventType =
  | "stateChanged"
  | "progressUpdated"
  | "observationSynced"
  | "observationFailed"
  | "networkChanged"
  | "syncStarted"
  | "syncCompleted"
  | "syncError";

type SyncEventListener = (event: SyncEventType, data?: unknown) => void;

const DEFAULT_SETTINGS: SyncSettings = {
  wifiOnly: false,
  autoSync: false,
  maxRetries: 10,
  retryDelayMs: 5000,
};

const AUTO_RETRY_INTERVAL_MS = 120000;
const AUTO_RETRY_MAX_ATTEMPTS = 20;
const AUTO_RETRY_MAX_BACKOFF_MS = 600000;

async function extractApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const text = await response.text();
    try {
      const json = JSON.parse(text);
      return json.error || json.message || fallback;
    } catch {
      return parseErrorMessage(new Error(text));
    }
  } catch {
    return fallback;
  }
}

function parseErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const msg = error.message;

    if (
      msg.includes("<!DOCTYPE") ||
      msg.includes("<html") ||
      msg.includes("502") ||
      msg.includes("503") ||
      msg.includes("504")
    ) {
      if (msg.includes("502"))
        return "Server temporarily unavailable (502). Will retry automatically.";
      if (msg.includes("503"))
        return "Server is restarting (503). Will retry automatically.";
      if (msg.includes("504"))
        return "Server took too long to respond (504). Will retry automatically.";
      return "Server returned an error page. Will retry automatically.";
    }

    if (
      msg.includes("timed out") ||
      msg.includes("AbortError") ||
      msg.includes("timeout")
    ) {
      return "Request timed out. Will retry automatically.";
    }

    if (
      msg.includes("Network request failed") ||
      msg.includes("network") ||
      msg.includes("fetch")
    ) {
      return "No internet connection. Will retry when connected.";
    }

    const jsonMatch = msg.match(/\{.*"error"\s*:\s*"([^"]+)"/);
    if (jsonMatch) return jsonMatch[1];

    return msg;
  }
  return "Unknown error occurred. Will retry automatically.";
}

class OfflineSyncService {
  private observations: Map<string, OfflineObservation> = new Map();
  private settings: SyncSettings = DEFAULT_SETTINGS;
  private store = new DurableQueueStore<OfflineObservation>(
    STORAGE_KEYS.PENDING_OBSERVATIONS,
    "ouvro_media",
    "OfflineSync",
  );
  private isInitialized = false;
  private isSyncing = false;
  private currentAbortController?: AbortController;
  private networkState: NetInfoState | null = null;
  private autoRetryTimer?: ReturnType<typeof setTimeout>;
  private autoRetryAttempts = 0;
  private syncProgress: SyncProgress = {
    isActive: false,
    overallProgress: 0,
    currentFileProgress: 0,
    filesUploaded: 0,
    filesTotal: 0,
    bytesUploaded: 0,
    bytesTotal: 0,
  };

  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    try {
      const [parsed, settingsData] = await Promise.all([
        this.store.load(),
        AsyncStorage.getItem(STORAGE_KEYS.SYNC_SETTINGS),
      ]);

      parsed.forEach((obs) => {
        if (
          obs.syncState === "uploading_metadata" ||
          obs.syncState === "uploading_media"
        ) {
          obs.syncState = "pending";
          obs.lastSyncError = "Upload interrupted - will retry";
        }

        obs.media.forEach((media) => {
          if (media.syncState === "uploading") {
            media.syncState = "pending";
            media.uploadProgress = 0;
            media.lastError = "Upload interrupted - will retry";
          }
        });

        this.observations.set(obs.localId, obs);
      });

      if (settingsData) {
        this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(settingsData) };
      }

      NetInfo.addEventListener((state) => {
        const wasConnected = this.networkState?.isConnected;
        this.networkState = state;
        this.emit("networkChanged", {
          isConnected: state.isConnected,
          isWifi: state.type === "wifi",
        });

        if (!wasConnected && state.isConnected) {
          this.autoRetryAttempts = 0;
          // Connectivity just came back after being offline. Give every
          // unfinished item a clean slate (reset retry counters, flip
          // failed/partial back to pending) so items that previously
          // exhausted their retries resume automatically instead of staying
          // parked. Media is never discarded by this.
          const resumeSync = () => {
            if (this.settings.autoSync) {
              this.startSync();
            } else if (this.getPendingCount() > 0) {
              this.scheduleAutoRetry();
            }
          };
          if (this.reviveIncompleteInMemory()) {
            // Persist the revived state BEFORE kicking off a sync so the revive
            // snapshot can't race with (and overwrite) the uploading-state
            // snapshot startSync writes.
            this.persist()
              .then(() => {
                this.emit("stateChanged");
                resumeSync();
              })
              .catch(resumeSync);
          } else {
            resumeSync();
          }
        }
      });

      this.networkState = await NetInfo.fetch();
      this.isInitialized = true;

      if (__DEV__)
        console.log(
          "[OfflineSync] Initialized with",
          this.observations.size,
          "pending observations",
        );

      if (this.getPendingCount() > 0 && this.isNetworkAvailable()) {
        this.scheduleAutoRetry();
      }
    } catch (error) {
      console.error("[OfflineSync] Initialization error:", error);
    }
  }

  subscribe(listener: SyncEventListener): () => void {
    return this.store.subscribe(
      listener as (event: string, data?: unknown) => void,
    );
  }

  private emit(event: SyncEventType, data?: unknown): void {
    this.store.emit(event, data);
  }

  private async persist(): Promise<void> {
    await this.store.save(Array.from(this.observations.values()));
  }

  async saveSettings(settings: Partial<SyncSettings>): Promise<void> {
    this.settings = { ...this.settings, ...settings };
    await AsyncStorage.setItem(
      STORAGE_KEYS.SYNC_SETTINGS,
      JSON.stringify(this.settings),
    );
    this.emit("stateChanged");
  }

  getSettings(): SyncSettings {
    return { ...this.settings };
  }

  async addObservation(
    observation: Omit<
      OfflineObservation,
      | "localId"
      | "syncState"
      | "retryCount"
      | "totalMediaSize"
      | "uploadedMediaSize"
      | "createdAt"
      | "modifiedAt"
    >,
  ): Promise<string> {
    const projectId = requireProjectId(observation.projectId, "observation");
    observation = { ...observation, projectId, archidocProjectId: projectId };
    const localId = `obs_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const now = new Date().toISOString();

    const durableMedia = await Promise.all(
      observation.media.map(async (m) => {
        const durableUri = await this.store.copyToDurableStorage(
          m.localUri,
          m.fileName,
        );
        return {
          ...m,
          localUri: durableUri,
          syncState: "pending" as MediaSyncState,
          uploadProgress: 0,
          retryCount: 0,
        };
      }),
    );

    const totalMediaSize = durableMedia.reduce(
      (sum, m) => sum + (m.fileSize || 0),
      0,
    );

    const offlineObs: OfflineObservation = {
      ...observation,
      localId,
      syncState: "pending",
      retryCount: 0,
      totalMediaSize,
      uploadedMediaSize: 0,
      createdAt: now,
      modifiedAt: now,
      media: durableMedia,
    };

    this.observations.set(localId, offlineObs);
    await this.persist();
    this.emit("stateChanged");

    if (__DEV__) console.log("[OfflineSync] Added observation:", localId);

    if (this.settings.autoSync && this.canSync()) {
      this.startSync();
    } else if (this.canSync()) {
      this.scheduleAutoRetry();
    }

    return localId;
  }

  /** Repair path: assign a project to an observation stuck without one. */
  async assignProject(
    localId: string,
    assignment: ProjectAssignment,
  ): Promise<void> {
    const obs = this.observations.get(localId);
    if (!obs) return;
    applyProjectAssignment(obs, assignment, new Date().toISOString());
    obs.archidocProjectId = obs.projectId;
    await this.persist();
    this.emit("stateChanged");
  }

  async updateObservation(
    localId: string,
    updates: Partial<
      Pick<
        OfflineObservation,
        "title" | "description" | "transcription" | "translatedText"
      >
    >,
  ): Promise<void> {
    const obs = this.observations.get(localId);
    if (!obs) return;

    obs.modifiedAt = new Date().toISOString();
    Object.assign(obs, updates);

    if (obs.syncState === "complete" || obs.syncState === "partial") {
      obs.syncState = "pending";
    }

    await this.persist();
    this.emit("stateChanged");
  }

  async removeObservation(localId: string): Promise<void> {
    const obs = this.observations.get(localId);
    if (obs) {
      for (const media of obs.media) {
        await this.store.deleteFile(media.localUri);
      }
    }

    this.observations.delete(localId);
    await this.persist();
    this.emit("stateChanged");
  }

  getObservations(): OfflineObservation[] {
    return Array.from(this.observations.values()).sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  getObservation(localId: string): OfflineObservation | undefined {
    return this.observations.get(localId);
  }

  getPendingCount(): number {
    return Array.from(this.observations.values()).filter(
      (obs) => obs.syncState !== "complete",
    ).length;
  }

  getSyncProgress(): SyncProgress {
    return { ...this.syncProgress };
  }

  isNetworkAvailable(): boolean {
    if (!this.networkState?.isConnected) return false;
    if (this.settings.wifiOnly && this.networkState.type !== "wifi")
      return false;
    return true;
  }

  private canSync(): boolean {
    return this.isNetworkAvailable() && !this.isSyncing;
  }

  private async preflightCheck(): Promise<boolean> {
    try {
      const baseUrl = getApiUrl();
      const url = new URL("/api/health", baseUrl);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(url.toString(), {
        method: "GET",
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      return response.ok || response.status === 404;
    } catch (error) {
      console.warn("[OfflineSync] Pre-flight check failed:", error);
      return false;
    }
  }

  private scheduleAutoRetry(): void {
    if (this.autoRetryTimer) {
      clearTimeout(this.autoRetryTimer);
    }

    if (this.autoRetryAttempts >= AUTO_RETRY_MAX_ATTEMPTS) {
      console.warn(
        "[OfflineSync] Max auto-retry attempts reached. Manual sync required.",
      );
      return;
    }

    const backoffMs = Math.min(
      AUTO_RETRY_INTERVAL_MS * Math.pow(1.5, this.autoRetryAttempts),
      AUTO_RETRY_MAX_BACKOFF_MS,
    );

    if (__DEV__) {
      console.log(
        `[OfflineSync] Scheduling auto-retry #${this.autoRetryAttempts + 1} in ${Math.round(backoffMs / 1000)}s`,
      );
    }

    this.autoRetryTimer = setTimeout(async () => {
      if (this.getPendingCount() > 0 && this.canSync()) {
        this.autoRetryAttempts++;
        await this.startSync();

        if (this.getPendingCount() > 0) {
          this.scheduleAutoRetry();
        } else {
          this.autoRetryAttempts = 0;
        }
      }
    }, backoffMs);
  }

  async startSync(): Promise<void> {
    if (!(await legacyCaptureDispatchAllowed())) return;
    if (this.isSyncing) {
      if (__DEV__) console.log("[OfflineSync] Sync already in progress");
      return;
    }

    if (!this.isNetworkAvailable()) {
      if (__DEV__) console.log("[OfflineSync] Network not available for sync");
      return;
    }

    // Attempt every unfinished observation. We deliberately do NOT gate on
    // retryCount here: the per-item counter only drives upload backoff timing,
    // not permanent eligibility. Automatic hammering is bounded by the
    // auto-retry scheduler (AUTO_RETRY_MAX_ATTEMPTS), which pauses — it never
    // parks items in an unrecoverable state.
    const pendingObs = this.getObservations().filter(
      (obs) => obs.syncState !== "complete",
    );

    if (pendingObs.length === 0) {
      if (__DEV__) console.log("[OfflineSync] No pending observations to sync");
      return;
    }

    const serverReachable = await this.preflightCheck();
    if (!serverReachable) {
      console.warn("[OfflineSync] Server unreachable, will retry later");
      pendingObs.forEach((obs) => {
        obs.lastSyncError = "Server unreachable. Will retry automatically.";
      });
      await this.persist();
      this.emit("stateChanged");
      this.scheduleAutoRetry();
      return;
    }

    this.isSyncing = true;
    this.currentAbortController = new AbortController();

    this.syncProgress = {
      isActive: true,
      overallProgress: 0,
      currentFileProgress: 0,
      filesUploaded: 0,
      filesTotal: pendingObs.reduce((sum, obs) => sum + obs.media.length, 0),
      bytesUploaded: 0,
      bytesTotal: pendingObs.reduce((sum, obs) => sum + obs.totalMediaSize, 0),
    };

    this.emit("syncStarted");
    this.emit("progressUpdated", this.syncProgress);

    let allSucceeded = true;

    try {
      for (const obs of pendingObs) {
        if (this.currentAbortController.signal.aborted) break;

        try {
          await this.syncObservation(obs);
        } catch {
          allSucceeded = false;
        }
      }

      this.emit("syncCompleted");
    } catch (error) {
      allSucceeded = false;
      console.error("[OfflineSync] Sync error:", error);
      this.emit("syncError", error);
    } finally {
      this.isSyncing = false;
      this.syncProgress.isActive = false;
      this.emit("progressUpdated", this.syncProgress);

      if (!allSucceeded && this.getPendingCount() > 0) {
        this.scheduleAutoRetry();
      } else {
        this.autoRetryAttempts = 0;
      }
    }
  }

  cancelSync(): void {
    if (this.currentAbortController) {
      this.currentAbortController.abort();
    }
    this.isSyncing = false;
    this.syncProgress.isActive = false;
    this.emit("stateChanged");
  }

  async retryObservation(localId: string): Promise<void> {
    const obs = this.observations.get(localId);
    if (!obs) return;

    obs.syncState = "pending";
    obs.retryCount = 0;
    obs.lastSyncError = undefined;

    obs.media.forEach((m) => {
      if (m.syncState === "failed") {
        m.syncState = "pending";
        m.retryCount = 0;
        m.lastError = undefined;
      }
    });

    await this.persist();
    this.emit("stateChanged");

    this.autoRetryAttempts = 0;
    if (this.canSync()) {
      this.startSync();
    }
  }

  // Revive every unfinished observation in memory: reset retry counters, flip
  // failed/partial back to pending, and clear stale errors so they become
  // eligible for sync again. In-flight uploads are left untouched. Returns
  // true if anything changed. Caller is responsible for persisting/emitting.
  private reviveIncompleteInMemory(): boolean {
    let changed = false;
    this.observations.forEach((obs) => {
      if (
        obs.syncState === "complete" ||
        obs.syncState === "uploading_metadata" ||
        obs.syncState === "uploading_media"
      ) {
        return;
      }
      obs.retryCount = 0;
      obs.lastSyncError = undefined;
      if (obs.syncState === "failed" || obs.syncState === "partial") {
        obs.syncState = "pending";
      }
      obs.media.forEach((m) => {
        if (m.syncState === "failed" || m.syncState === "pending") {
          m.syncState = "pending";
          m.retryCount = 0;
          m.lastError = undefined;
        }
      });
      changed = true;
    });
    return changed;
  }

  // Manual "retry everything" escape hatch for the Queue screen. Revives all
  // stuck/failed observations and kicks off a sync. Safe to call offline — the
  // revived items will sync on the next connection.
  async retryAllFailed(): Promise<void> {
    const changed = this.reviveIncompleteInMemory();
    if (changed) {
      await this.persist();
      this.emit("stateChanged");
    }
    this.autoRetryAttempts = 0;
    if (this.canSync()) {
      this.startSync();
    } else if (this.getPendingCount() > 0) {
      this.scheduleAutoRetry();
    }
  }

  private async syncObservation(obs: OfflineObservation): Promise<void> {
    if (!(await legacyCaptureDispatchAllowed())) return;
    const localId = obs.localId;
    this.syncProgress.currentObservationId = localId;

    try {
      obs.lastSyncAttempt = new Date().toISOString();

      if (!obs.remoteObservationId) {
        obs.syncState = "uploading_metadata";
        this.emit("stateChanged");
        await this.persist();

        const response = await apiRequest(
          "POST",
          "/api/archidoc/create-observation",
          {
            projectId: obs.archidocProjectId,
            title: obs.title,
            description: obs.description,
            transcription: obs.transcription,
            translatedText: obs.translatedText,
            contractorName: obs.contractorName,
            contractorEmail: obs.contractorEmail,
          },
        );

        if (!response.ok) {
          throw new Error(
            await extractApiError(response, "Failed to create observation"),
          );
        }

        const result = await response.json();
        obs.remoteObservationId = result.archidocObservationId;
        await this.persist();
      }

      obs.syncState = "uploading_media";
      this.emit("stateChanged");
      await this.persist();

      const pendingMedia = obs.media.filter((m) => m.syncState !== "complete");

      for (const media of pendingMedia) {
        if (this.currentAbortController?.signal.aborted) {
          throw new Error("Sync cancelled");
        }

        try {
          await this.uploadMedia(obs, media);
        } catch (mediaError) {
          console.error(
            `[OfflineSync] Media ${media.fileName} failed:`,
            mediaError,
          );
          media.syncState = "failed";
          media.lastError = parseErrorMessage(mediaError);
        }
      }

      const allComplete = obs.media.every((m) => m.syncState === "complete");

      if (allComplete) {
        obs.syncState = "complete";
        obs.uploadedMediaSize = obs.totalMediaSize;
        obs.syncCompletedAt = new Date().toISOString();
        this.emit("observationSynced", {
          localId,
          remoteId: obs.remoteObservationId,
        });
      } else {
        const someComplete = obs.media.some((m) => m.syncState === "complete");
        obs.syncState = someComplete ? "partial" : "failed";
        obs.retryCount++;
        const failedFiles = obs.media
          .filter((m) => m.syncState === "failed")
          .map((m) => m.fileName)
          .join(", ");
        obs.lastSyncError = `Failed files: ${failedFiles}. Will retry automatically.`;
        this.emit("observationFailed", { localId, error: obs.lastSyncError });
      }
    } catch (error) {
      obs.syncState = "failed";
      obs.retryCount++;
      obs.lastSyncError = parseErrorMessage(error);
      this.emit("observationFailed", { localId, error: obs.lastSyncError });
    }

    await this.persist();
    this.emit("stateChanged");
  }

  private async uploadMedia(
    obs: OfflineObservation,
    media: OfflineMedia,
  ): Promise<void> {
    if (!obs.remoteObservationId) {
      throw new Error("No remote observation ID");
    }

    if (!media.localUri || media.localUri.startsWith("mock://")) {
      media.syncState = "complete";
      media.uploadProgress = 100;
      return;
    }

    this.syncProgress.currentMediaId = media.id;
    media.syncState = "uploading";
    this.emit("progressUpdated", this.syncProgress);

    try {
      const fileInfo = await FileSystem.getInfoAsync(media.localUri);
      if (!fileInfo.exists) {
        throw new Error("File not found: " + media.localUri);
      }

      const fileSize =
        ("size" in fileInfo ? fileInfo.size : undefined) ?? media.fileSize ?? 0;

      media.uploadProgress = 5;
      this.syncProgress.currentFileProgress = 5;
      this.emit("progressUpdated", this.syncProgress);

      if (this.currentAbortController?.signal.aborted) {
        throw new Error("Upload cancelled");
      }

      const urlResponse = await apiRequest("POST", "/api/archidoc/upload-url", {
        fileName: media.fileName,
        contentType: media.contentType,
        assetType: media.type,
      });

      if (!urlResponse.ok) {
        throw new Error(
          await extractApiError(urlResponse, "Failed to get upload URL"),
        );
      }

      const { uploadURL, objectPath } = await urlResponse.json();

      media.uploadProgress = 10;
      this.syncProgress.currentFileProgress = 10;
      this.emit("progressUpdated", this.syncProgress);

      const uploadTask = FileSystem.createUploadTask(
        uploadURL,
        media.localUri,
        {
          httpMethod: "PUT",
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          // Use a FOREGROUND session. The legacy default is BACKGROUND, whose
          // separate-process URLSession is unreliable in Expo Go and gets
          // cancelled mid-upload ("Upload cancelled"). The user is actively
          // watching sync progress, so a foreground session is correct here.
          sessionType: FileSystem.FileSystemSessionType.FOREGROUND,
          headers: { "Content-Type": media.contentType },
        },
        (progress) => {
          const percent =
            10 +
            Math.round(
              (progress.totalBytesSent / progress.totalBytesExpectedToSend) *
                80,
            );
          media.uploadProgress = percent;
          this.syncProgress.currentFileProgress = percent;

          const previousMediaBytes = obs.media
            .filter((m) => m.syncState === "complete")
            .reduce((sum, m) => sum + (m.fileSize || 0), 0);

          this.syncProgress.bytesUploaded =
            previousMediaBytes + progress.totalBytesSent;
          this.syncProgress.overallProgress = Math.round(
            (this.syncProgress.bytesUploaded / this.syncProgress.bytesTotal) *
              100,
          );

          this.emit("progressUpdated", this.syncProgress);
        },
      );

      const uploadResult = await uploadTask.uploadAsync();

      if (
        !uploadResult ||
        uploadResult.status < 200 ||
        uploadResult.status >= 300
      ) {
        throw new Error(
          `Storage upload failed with status ${uploadResult?.status}`,
        );
      }

      media.uploadProgress = 95;
      this.syncProgress.currentFileProgress = 95;
      this.emit("progressUpdated", this.syncProgress);

      const registerResponse = await apiRequest(
        "POST",
        "/api/archidoc/register-asset",
        {
          observationId: obs.remoteObservationId,
          assetType: media.type,
          objectPath,
          fileName: media.fileName,
          mimeType: media.contentType,
        },
      );

      if (!registerResponse.ok) {
        throw new Error(
          await extractApiError(registerResponse, "Failed to register asset"),
        );
      }

      media.remoteUrl = objectPath;
      media.syncState = "complete";
      media.uploadProgress = 100;

      this.syncProgress.filesUploaded++;
      obs.uploadedMediaSize += fileSize;

      this.emit("progressUpdated", this.syncProgress);
      await this.persist();
    } catch (error) {
      media.syncState = "failed";
      media.retryCount++;
      media.lastError = parseErrorMessage(error);

      if (media.retryCount < this.settings.maxRetries) {
        const backoffMs =
          this.settings.retryDelayMs *
          Math.pow(2, Math.min(media.retryCount - 1, 5));
        if (__DEV__)
          console.log(
            `[OfflineSync] Retrying media ${media.fileName} in ${backoffMs}ms (attempt ${media.retryCount}/${this.settings.maxRetries})`,
          );
        await this.delay(backoffMs);
        media.syncState = "pending";
        return this.uploadMedia(obs, media);
      }

      throw error;
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async clearCompleted(): Promise<void> {
    const completed = Array.from(this.observations.entries()).filter(
      ([_, obs]) => obs.syncState === "complete",
    );

    for (const [id, obs] of completed) {
      for (const media of obs.media) {
        if (media.syncState === "complete" && media.remoteUrl) {
          await this.store.deleteFile(media.localUri);
        }
      }
      this.observations.delete(id);
    }

    await this.persist();
    this.emit("stateChanged");
  }

  getAutoRetryInfo(): {
    attempts: number;
    maxAttempts: number;
    isScheduled: boolean;
  } {
    return {
      attempts: this.autoRetryAttempts,
      maxAttempts: AUTO_RETRY_MAX_ATTEMPTS,
      isScheduled: !!this.autoRetryTimer,
    };
  }
}

export const offlineSyncService = new OfflineSyncService();
