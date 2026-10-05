// Deliberately isolated from all existing OUVRO databases and queues.
const DB_NAME = "ouvro-capture-photo-v1";
const STORE = "photoRecords";
const LOCK = "ouvro-capture-photo-dispatch-v1";
const MAX_ATTEMPTS = 5;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const FIELD_KEYS = new Set([
  "localId",
  "type",
  "title",
  "description",
  "severity",
  "contractorName",
  "location",
  "capturedAt",
]);
const RECORD_KEYS = new Set([
  "localId",
  "projectId",
  "blob",
  "fileName",
  "contentType",
  "sha256",
  "fields",
  "stage",
  "state",
  "attempts",
  "nextAttemptAt",
  "createdAt",
  "reason",
  "acknowledgedAt",
  "archidocSnagId",
  "workflow",
  "lastAttemptAt",
]);
const KNOWN_CODES = new Set([
  "NORMAL_CAPTURE_NOT_AVAILABLE",
  "CAPTURE_PILOT_DISABLED",
  "CAPTURE_NOT_AVAILABLE",
  "CAPTURE_DISPATCH_PAUSED",
  "CAPTURE_TEST_NOT_CONFIGURED",
  "CAPTURE_TEST_ONLY",
  "UPLOAD_EXPIRED",
  "PHOTO_NOT_UPLOADED",
  "IDEMPOTENCY_CONFLICT",
  "INVALID_PHOTO",
  "PHOTO_CONTENT_MISMATCH",
  "ROOM_NOT_IN_PROJECT",
]);
export const pilotDisabled = (error) =>
  [
    "NORMAL_CAPTURE_NOT_AVAILABLE",
    "CAPTURE_PILOT_DISABLED",
    "CAPTURE_NOT_AVAILABLE",
    "CAPTURE_DISPATCH_PAUSED",
    "CAPTURE_TEST_NOT_CONFIGURED",
  ].includes(error?.code);
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let database;

const SAFE_NAMES = new Set([
  "AbortError",
  "ConstraintError",
  "DataCloneError",
  "DataError",
  "InvalidStateError",
  "NotFoundError",
  "QuotaExceededError",
  "SecurityError",
  "TransactionInactiveError",
  "UnknownError",
  "VersionError",
]);
export class LocalSaveError extends Error {
  constructor(stage, cause, issues) {
    super("Local capture operation failed");
    this.stage = stage;
    this.safeName = SAFE_NAMES.has(cause?.name) ? cause.name : "UnknownError";
    this.issues = issues;
  }
}
export function localSaveDiagnostic(error) {
  return error instanceof LocalSaveError
    ? {
        stage: error.stage,
        name: error.safeName,
        ...(error.issues ? { issues: error.issues } : {}),
      }
    : { stage: "form", name: "UnknownError" };
}

export class CaptureError extends Error {
  constructor(status = 0, code = "NETWORK", retryAfter = 0) {
    super("Capture request could not be completed");
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function retryDelay(value) {
  if (!value) return 0;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}

export async function responseError(response) {
  let code = "REQUEST_FAILED";
  try {
    const data = await response.json();
    const candidate =
      typeof data.error === "string"
        ? data.error
        : (data.error?.code ?? data.code);
    if (KNOWN_CODES.has(candidate)) code = candidate;
  } catch {
    /* Never surface a response body. */
  }
  return new CaptureError(
    response.status,
    code,
    retryDelay(response.headers.get("Retry-After")),
  );
}

async function db() {
  if (!database)
    database = new Promise((resolve, reject) => {
      let request;
      try {
        request = indexedDB.open(DB_NAME, 1);
      } catch (error) {
        reject(new LocalSaveError("open", error));
        return;
      }
      request.onupgradeneeded = () =>
        request.result.createObjectStore(STORE, { keyPath: "localId" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new LocalSaveError("open", request.error));
      request.onblocked = () => reject(new LocalSaveError("open-blocked"));
    });
  return database;
}

async function transaction(mode, action, stage = "read") {
  const connection = await db();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = connection.transaction(STORE, mode);
    } catch (error) {
      reject(new LocalSaveError(stage, error));
      return;
    }
    let result;
    let request;
    try {
      request = action(tx.objectStore(STORE));
    } catch (error) {
      reject(new LocalSaveError(stage, error));
      return;
    }
    request.onsuccess = () => {
      result = request.result;
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () =>
      reject(new LocalSaveError(stage, tx.error || request.error));
  });
}

export const listRecords = () =>
  transaction("readonly", (store) => store.getAll());
const getRecord = (id) => transaction("readonly", (store) => store.get(id));
const putRecord = (record) =>
  transaction("readwrite", (store) => store.put(record), "checkpoint");

export function validRecord(record) {
  const f = record?.fields;
  return !!(
    f &&
    UUID.test(record.localId) &&
    record.localId === f.localId &&
    Object.keys(record).every((key) => RECORD_KEYS.has(key)) &&
    (record.workflow === undefined || record.workflow === "photo-defaut") &&
    [
      "queued",
      "sending",
      "retry",
      "blocked",
      "excluded",
      "acknowledged",
    ].includes(record.state) &&
    typeof record.projectId === "string" &&
    record.projectId &&
    record.blob instanceof Blob &&
    record.blob.size > 0 &&
    record.blob.size <= 12 * 1024 * 1024 &&
    TYPES.has(record.blob.type) &&
    record.contentType === record.blob.type &&
    typeof record.fileName === "string" &&
    record.fileName.length <= 240 &&
    /^[a-f0-9]{64}$/.test(record.sha256) &&
    Object.keys(f).every((key) => FIELD_KEYS.has(key)) &&
    ["defaut", "reserve"].includes(f.type) &&
    typeof f.title === "string" &&
    f.title.trim() &&
    f.title.length <= 240 &&
    typeof f.capturedAt === "string" &&
    Number.isFinite(Date.parse(f.capturedAt)) &&
    (f.severity === undefined ||
      ["minor", "major", "critical"].includes(f.severity)) &&
    ["description", "contractorName", "location"].every(
      (key) => f[key] === undefined || typeof f[key] === "string",
    ) &&
    (f.description === undefined || f.description.length <= 10000) &&
    (f.contractorName === undefined || f.contractorName.length <= 240) &&
    ["upload", "submit"].includes(record.stage) &&
    Number.isInteger(record.attempts) &&
    record.attempts >= 0
  );
}

export async function saveRecord(record) {
  if (!validRecord(record)) {
    const issues = [];
    if (!UUID.test(record?.localId)) issues.push("invalid-local-id");
    if (record?.localId !== record?.fields?.localId) issues.push("id-mismatch");
    if (!(record?.blob instanceof Blob)) issues.push("missing-photo-blob");
    if (record?.blob?.type !== record?.contentType)
      issues.push("photo-type-mismatch");
    if (!record?.projectId) issues.push("missing-project");
    if (Object.keys(record || {}).some((key) => !RECORD_KEYS.has(key)))
      issues.push("unsupported-record-field");
    if (!issues.length) issues.push("invalid-photo-or-fields");
    throw new LocalSaveError("validate", undefined, issues);
  }
  // add, not put: a UUID can never silently replace an existing capture.
  await transaction("readwrite", (store) => store.add(record), "write");
  // A readback failure is explicitly ambiguous: never retry or mint a new ID.
  const stored = await transaction(
    "readonly",
    (store) => store.get(record.localId),
    "readback",
  );
  if (
    !stored ||
    stored.sha256 !== record.sha256 ||
    stored.blob?.size !== record.blob.size ||
    JSON.stringify(stored.fields) !== JSON.stringify(record.fields)
  ) {
    throw new LocalSaveError("readback", undefined, ["saved-record-mismatch"]);
  }
}

export const reasons = {
  CAPTURE_TEST_NOT_CONFIGURED:
    "The single test ID is not configured. Nothing will be uploaded or sent.",
  CAPTURE_TEST_ONLY:
    "This record is outside the approved single défaut test. It is retained without delivery.",
  CAPTURE_DISPATCH_PAUSED:
    "Capture delivery is not approved yet. This record is saved locally without spending retries.",
  CAPTURE_PILOT_DISABLED:
    "The photo pilot is disabled. This record is preserved without spending retries. Check access after activation is approved.",
  NETWORK: "Delivery could not be confirmed. The original record is safe here.",
  AUTH: "Capture consent or access needs checking. Reconnect explicitly to continue.",
  IDEMPOTENCY_CONFLICT:
    "This ID conflicts with an existing record. Sending is stopped; keep this record for review.",
  INVALID_PHOTO:
    "The photo was rejected. Create a corrected copy with a new photograph.",
  PHOTO_CONTENT_MISMATCH:
    "The photo did not pass validation. Create a corrected copy with a new photograph.",
  ROOM_NOT_IN_PROJECT:
    "The room is no longer valid. Reload rooms and select a room in a corrected copy.",
  INVALID_REQUEST:
    "The record was rejected. Review the fields in a corrected copy.",
  RATE_LIMIT: "The service asked us to wait before sending again.",
  UNAVAILABLE: "The service is temporarily unavailable.",
  UPLOAD_EXPIRED:
    "The photo upload expired. The same photo and ID will be uploaded again.",
  PHOTO_NOT_UPLOADED: "The service needs the original photo uploaded again.",
  UPLOAD_FAILED:
    "The photo upload was not confirmed. The original photo is retained.",
  INVALID_RESPONSE:
    "The service returned an unexpected response. Delivery is not confirmed.",
  EXCLUDED:
    "This record does not match the photo-only contract. It is retained and will not be sent.",
};

export class Dispatcher {
  constructor({
    request,
    access,
    changed,
    paused,
    roomInvalid,
    message,
    storageError,
  }) {
    Object.assign(this, {
      request,
      access,
      changed,
      paused,
      roomInvalid,
      message,
      storageError,
    });
    this.running = false;
    this.timer = null;
    this.channel =
      typeof BroadcastChannel === "function"
        ? new BroadcastChannel("ouvro-capture-photo-v1")
        : null;
    if (this.channel)
      this.channel.onmessage = (event) => {
        if (event.data === "queue") {
          void this.changed();
          this.kick();
        }
        if (event.data === "disconnect") this.paused();
        if (event.data === "pilot-disabled")
          this.paused("CAPTURE_PILOT_DISABLED");
        if (event.data === "dispatch-paused")
          this.paused("CAPTURE_DISPATCH_PAUSED");
      };
    window.addEventListener("online", () => this.kick());
    window.addEventListener("offline", () => this.stop());
  }
  supported() {
    return !!navigator.locks?.request;
  }
  notify() {
    void this.changed();
    this.channel?.postMessage("queue");
  }
  disconnect() {
    this.stop();
    this.channel?.postMessage("disconnect");
  }
  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }
  async retry(id) {
    if (!this.supported()) return;
    await navigator.locks.request(LOCK, async () => {
      const r = await getRecord(id);
      if (
        !r ||
        !this.access().ready ||
        r.projectId !== this.access().projectId ||
        r.localId !== this.access().testLocalId ||
        r.state !== "retry" ||
        !validRecord(r) ||
        r.nextAttemptAt > Date.now()
      )
        return;
      // Explicit user retry opens a fresh bounded attempt budget, preserving bytes/fields/stage.
      r.state = "queued";
      r.attempts = 0;
      r.nextAttemptAt = 0;
      await putRecord(r);
    });
    this.notify();
    this.kick();
  }
  kick() {
    this.stop();
    if (!this.supported()) {
      this.message(
        "Automatic delivery is paused: this browser cannot safely coordinate multiple tabs. Your records can still be saved. Use a browser with Web Locks to send.",
      );
      return;
    }
    if (this.running || !navigator.onLine || !this.access().ready) return;
    this.running = true;
    void navigator.locks
      .request(LOCK, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          this.message(
            "Another tab is delivering records. This tab will not race it.",
          );
          return;
        }
        const records = (await listRecords()).sort(
          (a, b) => a.createdAt - b.createdAt,
        );
        for (const r of records) {
          const access = this.access();
          if (!navigator.onLine || !access.ready) break;
          if (access.singleAttemptOnly && r.attempts > 0) continue;
          if (
            r.state === "acknowledged" ||
            r.state === "blocked" ||
            r.state === "excluded" ||
            r.state === "retry"
          )
            continue;
          if (
            r.projectId !== access.projectId ||
            !access.testLocalId ||
            r.localId !== access.testLocalId
          )
            continue;
          if (!validRecord(r)) {
            r.state = "excluded";
            r.reason = "EXCLUDED";
            await putRecord(r);
            this.notify();
            continue;
          }
          if (r.attempts >= MAX_ATTEMPTS) {
            r.state = "retry";
            await putRecord(r);
            this.notify();
            continue;
          }
          if (r.nextAttemptAt > Date.now()) continue;
          r.attempts += 1;
          r.lastAttemptAt = new Date().toISOString();
          r.state = "sending";
          await putRecord(r);
          this.notify();
          try {
            if (r.stage === "upload") {
              const grant = await this.request(
                `/api/capture-pilot/projects/${encodeURIComponent(r.projectId)}/uploads`,
                {
                  localId: r.localId,
                  fileName: r.fileName,
                  contentType: r.contentType,
                  size: r.blob.size,
                  sha256: r.sha256,
                },
              );
              if (!this.access().ready || !navigator.onLine)
                throw new CaptureError(0);
              await this.upload(grant, r.blob);
              // Crash-safe checkpoint. All future ambiguous replays MUST submit first.
              r.stage = "submit";
              await putRecord(r);
            }
            if (!this.access().ready || !navigator.onLine)
              throw new CaptureError(0);
            const receipt = await this.request(
              `/api/capture-pilot/projects/${encodeURIComponent(r.projectId)}/snags`,
              r.fields,
            );
            if (
              typeof receipt.archidocSnagId !== "string" ||
              !receipt.archidocSnagId ||
              typeof receipt.duplicate !== "boolean"
            )
              throw new CaptureError(0, "INVALID_RESPONSE");
            r.state = "acknowledged";
            r.reason = "";
            r.acknowledgedAt = new Date().toISOString();
            // Receipt ID is non-secret, but never needed for dispatch.
            r.archidocSnagId = receipt.archidocSnagId;
            await putRecord(r);
          } catch (error) {
            const e =
              error instanceof CaptureError ? error : new CaptureError(0);
            if (pilotDisabled(e)) {
              r.state = "queued";
              r.reason =
                e.code === "CAPTURE_DISPATCH_PAUSED"
                  ? "CAPTURE_DISPATCH_PAUSED"
                  : "CAPTURE_PILOT_DISABLED";
              r.attempts = Math.max(0, r.attempts - 1);
              r.nextAttemptAt = 0;
              this.paused(r.reason);
              this.channel?.postMessage(
                r.reason === "CAPTURE_DISPATCH_PAUSED"
                  ? "dispatch-paused"
                  : "pilot-disabled",
              );
            } else if (e.status === 401 || e.status === 403) {
              r.state = "queued";
              r.reason = "AUTH";
              r.nextAttemptAt = 0;
              this.paused();
            } else if (
              e.code === "IDEMPOTENCY_CONFLICT" ||
              e.status === 400 ||
              e.status === 422
            ) {
              r.state = "blocked";
              r.reason =
                e.code === "REQUEST_FAILED"
                  ? e.status === 400
                    ? "INVALID_REQUEST"
                    : "INVALID_PHOTO"
                  : e.code;
              if (r.reason === "ROOM_NOT_IN_PROJECT") void this.roomInvalid();
            } else {
              if (
                e.code === "UPLOAD_EXPIRED" ||
                e.code === "PHOTO_NOT_UPLOADED"
              )
                r.stage = "upload";
              const transient =
                e.status === 0 ||
                e.status === 408 ||
                e.status === 429 ||
                e.status >= 500 ||
                e.code === "UPLOAD_EXPIRED" ||
                e.code === "PHOTO_NOT_UPLOADED";
              r.state =
                transient &&
                r.attempts < MAX_ATTEMPTS &&
                !this.access().manualRetryOnly
                  ? "queued"
                  : "retry";
              r.reason =
                e.status === 429
                  ? "RATE_LIMIT"
                  : e.status >= 500
                    ? "UNAVAILABLE"
                    : e.code;
              r.nextAttemptAt =
                Date.now() +
                Math.max(
                  e.retryAfter,
                  Math.min(60000, 2000 * 2 ** (r.attempts - 1)),
                );
            }
            await putRecord(r);
          }
          this.notify();
        }
        const pending = (await listRecords()).filter(
          (r) =>
            r.projectId === this.access().projectId &&
            r.localId === this.access().testLocalId &&
            (!this.access().singleAttemptOnly || r.attempts === 0) &&
            r.state === "queued" &&
            r.attempts < MAX_ATTEMPTS,
        );
        if (pending.length && this.access().ready && navigator.onLine) {
          const due = Math.min(
            ...pending.map((r) => r.nextAttemptAt || Date.now()),
          );
          // One timer, at most five attempts. No polling or automatic auth refresh.
          this.timer = setTimeout(
            () => this.kick(),
            Math.min(2147483647, Math.max(100, due - Date.now())),
          );
        }
      })
      .catch((error) => {
        this.storageError?.(error);
        this.message(
          "Delivery paused: local storage could not be updated safely. Check browser storage, then check access.",
        );
      })
      .finally(() => {
        this.running = false;
      });
  }
  async upload(grant, blob) {
    let url;
    try {
      url = new URL(grant.uploadURL);
    } catch {
      throw new CaptureError(0, "INVALID_RESPONSE");
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      grant.method !== "PUT" ||
      !Number.isFinite(Date.parse(grant.expiresAt)) ||
      !grant.headers ||
      typeof grant.headers !== "object" ||
      Array.isArray(grant.headers) ||
      Object.values(grant.headers).some((v) => typeof v !== "string") ||
      Object.keys(grant.headers).some((k) =>
        /^(authorization|cookie|x-csrf-token)$/i.test(k),
      )
    )
      throw new CaptureError(0, "INVALID_RESPONSE");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch(url.href, {
        method: "PUT",
        headers: grant.headers,
        body: blob,
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
      if (!response.ok) {
        // Signed storage errors are not delegated-auth failures.
        throw new CaptureError(
          response.status === 429 || response.status >= 500
            ? response.status
            : 0,
          "UPLOAD_FAILED",
          retryDelay(response.headers.get("Retry-After")),
        );
      }
    } finally {
      clearTimeout(timeout);
    }
  }
}
