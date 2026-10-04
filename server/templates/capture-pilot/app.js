import {
  CaptureError,
  Dispatcher,
  listRecords,
  saveRecord,
  reasons,
  responseError,
  pilotDisabled,
} from "./queue.js";

const $ = (id) => document.getElementById(id);
let csrf = "";
let enabled = false;
let connected = false;
let dispatchEnabled = false;
let approvedProjectId = "";
let rooms = [];
let roomsReady = false;
let busy = false;
let photo = null;
let previewURL = "";
let photoVersion = 0;
let generation = 0;
let storageReady = false;
let testLocalId = null;
let testRecord = null;
// Memory-only authorization for this tab, never restored from local storage.
let sendRequested = false;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let consentRequired = false;
const outcome = new URL(location.href).searchParams.get("archidocAuth");
// Remove all OAuth callback parameters before bootstrap, rendering, or storage.
history.replaceState(null, "", location.pathname);
if (outcome === "failed" || outcome === "denied") {
  $("auth-outcome").textContent =
    outcome === "denied"
      ? "Capture consent was declined. Nothing was sent. Connect again only when you are ready to approve capture."
      : "Connection could not be completed. Start a fresh connection manually to approve capture.";
  $("auth-outcome").hidden = false;
}

function showError(text = "") {
  $("global-error").textContent = text;
  $("global-error").hidden = !text;
}
function eligibleTest(record) {
  return !!(
    testLocalId &&
    record?.localId === testLocalId &&
    record.projectId === approvedProjectId &&
    record.fields?.localId === testLocalId &&
    record.fields.type === "defaut" &&
    record.contentType === "image/jpeg" &&
    record.blob?.type === "image/jpeg" &&
    typeof record.fields.title === "string" &&
    record.fields.title.startsWith("TEST — ")
  );
}
function canSendTest() {
  return (
    enabled &&
    connected &&
    dispatchEnabled &&
    !!csrf &&
    !busy &&
    storageReady &&
    navigator.onLine &&
    dispatcher.supported() &&
    eligibleTest(testRecord) &&
    ["queued", "sending", "retry"].includes(testRecord.state) &&
    !(testRecord.nextAttemptAt > Date.now())
  );
}
function locationValue() {
  // Never trim or otherwise normalize an approved reference.
  const reference = $("room").value;
  const detail = $("location-detail").value.trim();
  return reference && detail ? `${reference} — ${detail}` : reference || detail;
}
function validateLocation() {
  const invalid = locationValue().length > 500;
  $("location-error").textContent = invalid
    ? `Location is ${locationValue().length} UTF-16 code units; maximum 500. Shorten the manual detail or choose another approved reference. The reference will not be trimmed.`
    : "";
  $("location-error").hidden = !invalid;
  return !invalid;
}
function controls() {
  $("connect").disabled =
    busy || !enabled || connected || !csrf || !navigator.onLine;
  $("refresh").disabled = busy || !navigator.onLine;
  $("logout").disabled = busy || !csrf || !navigator.onLine;
  // An established approval remains usable for local-only saving when offline.
  $("capture-fields").disabled =
    !approvedProjectId ||
    !enabled ||
    !testLocalId ||
    !!testRecord ||
    !storageReady ||
    busy ||
    !crypto.subtle;
  $("save").disabled = !photo || !testLocalId || !!testRecord;
  $("save").textContent = dispatchEnabled
    ? "Save test locally · send separately"
    : "Save test locally only";
  $("send-test").disabled = !canSendTest() || sendRequested;
  $("test-message").textContent = !testLocalId
    ? enabled && !connected
      ? "Connect with fresh capture consent to load the configured test. Nothing will be sent automatically."
      : "Test not configured or unavailable. Saving and sending are disabled."
    : testRecord
      ? "This test ID already has a retained record. Saving another photo or replacing it is disabled, including after reload."
      : "One configured défaut test. Save one photo locally, then explicitly send it.";
  $("test-id").textContent = testLocalId
    ? `Configured test ID: ${testLocalId}`
    : "";
  $("reload-rooms").disabled = busy || !connected || !navigator.onLine;
  $("network-state").textContent = navigator.onLine
    ? "Browser online"
    : "Offline · stored here";
  if (!crypto.subtle) {
    $("form-message").textContent =
      "Capture is disabled: use HTTPS in a current browser with checksum support.";
  }
}
async function request(path, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "include",
      cache: "no-store",
      headers:
        body === undefined
          ? {}
          : { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw await responseError(response);
    if (response.status === 204) return {};
    try {
      return await response.json();
    } catch {
      throw new CaptureError(0, "INVALID_RESPONSE");
    }
  } finally {
    clearTimeout(timeout);
  }
}
function pauseAccess(code) {
  ++generation;
  sendRequested = false;
  dispatchEnabled = false;
  if (code === "CAPTURE_DISPATCH_PAUSED") {
    dispatcher.stop();
    $("connection-message").textContent =
      "Capture delivery is paused pending approval. Saved records stay in this browser. Use Check access after delivery is explicitly enabled.";
    $("dispatcher-message").textContent =
      "No queued photos will be uploaded or submitted.";
    controls();
    return;
  }
  connected = false;
  if (pilotDisabled({ code })) {
    enabled = false;
    dispatcher.stop();
    $("connection-message").textContent =
      "Photo pilot disabled. Saved records are preserved without spending retries. After activation is approved, use Check access; no reconnection or delivery will start automatically.";
    $("dispatcher-message").textContent = "Delivery paused by the server.";
    controls();
    return;
  }
  consentRequired = true;
  dispatcher.stop();
  $("connection-message").textContent =
    "Sending paused. Check access or explicitly reconnect to approve capture. Saved records remain here.";
  controls();
}
const dispatcher = new Dispatcher({
  request,
  access: () => ({
    ready:
      enabled &&
      connected &&
      dispatchEnabled &&
      !!testLocalId &&
      sendRequested &&
      storageReady &&
      !!csrf &&
      !busy,
    projectId: approvedProjectId,
    testLocalId,
  }),
  changed: renderQueue,
  paused: pauseAccess,
  roomInvalid: reloadRooms,
  message: (text) => {
    $("dispatcher-message").textContent = text;
  },
});

function textNode(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}
async function renderQueue() {
  try {
    const records = (await listRecords()).sort(
      (a, b) => b.createdAt - a.createdAt,
    );
    storageReady = true;
    testRecord = records.find((r) => r.localId === testLocalId) || null;
    $("queue-count").textContent = `(${records.length})`;
    const fragment = document.createDocumentFragment();
    if (!records.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      const symbol = document.createElement("div");
      symbol.className = "empty-symbol";
      symbol.setAttribute("aria-hidden", "true");
      empty.append(
        symbol,
        textNode("h3", "Your fieldbook starts here."),
        textNode(
          "p",
          "Save a photograph and a manual title. Its delivery status will appear here.",
          "note",
        ),
      );
      fragment.append(empty);
    }
    for (const r of records) {
      const item = document.createElement("article");
      item.className = "queue-item";
      item.dataset.localId = r.localId;
      const labels = {
        queued: "Saved · waiting",
        sending: "Sending",
        retry: "Paused · retry available",
        blocked: "Stopped · correction needed",
        excluded: "Excluded · retained",
        acknowledged: "Response received · not verified",
      };
      const excludedProject =
        r.projectId !== approvedProjectId && r.state !== "acknowledged";
      const unrelated = !eligibleTest(r);
      item.append(
        textNode(
          "h3",
          typeof r.fields?.title === "string"
            ? r.fields.title
            : "Retained record",
        ),
      );
      item.append(
        textNode(
          "span",
          unrelated
            ? "Paused · outside this controlled test"
            : excludedProject
              ? "Paused · different approved project"
              : labels[r.state] || "Retained · not dispatched",
          `badge${["retry", "blocked", "excluded"].includes(r.state) ? " problem" : ""}`,
        ),
      );
      const date = Date.parse(r.fields?.capturedAt);
      item.append(
        textNode(
          "p",
          `${Number.isFinite(date) ? new Date(date).toLocaleString() : "Capture time unavailable"} · ${r.stage === "submit" ? "Submission checkpoint" : "Photo checkpoint"}\nID ${r.localId} · ${r.attempts || 0} / 5 attempts`,
          "queue-meta",
        ),
      );
      if (r.reason)
        item.append(
          textNode(
            "p",
            ([
              "INVALID_REQUEST",
              "INVALID_PHOTO",
              "PHOTO_CONTENT_MISMATCH",
              "ROOM_NOT_IN_PROJECT",
            ].includes(r.reason)
              ? "Delivery stopped. The original record is retained; corrected copies are disabled for this controlled test."
              : reasons[r.reason]) ||
              "Delivery stopped. The original record is retained for review.",
            "queue-reason",
          ),
        );
      if (r.state === "acknowledged")
        item.append(
          textNode(
            "p",
            `ARCHIDOC response received, not verified. ARCHIDOC record ID: ${r.archidocSnagId || "not available"}. Check the actual photo, défaut classification and location in ARCHIDOC. This record will not be sent again.`,
            "note",
          ),
        );
      const actions = document.createElement("div");
      actions.className = "queue-actions";
      if (r.state === "retry") {
        const retry = textNode("button", "Retry same record");
        retry.type = "button";
        retry.dataset.action = "retry";
        const waiting = r.nextAttemptAt > Date.now();
        retry.disabled =
          unrelated ||
          !sendRequested ||
          busy ||
          !connected ||
          !dispatchEnabled ||
          !enabled ||
          !navigator.onLine ||
          !dispatcher.supported() ||
          waiting;
        retry.onclick = () => {
          if (!eligibleTest(r) || !sendRequested || !canSendTest()) return;
          retry.disabled = true;
          void dispatcher
            .retry(r.localId)
            .catch(() =>
              showError("Could not safely update this record. It is retained."),
            );
        };
        actions.append(retry);
        if (waiting)
          item.append(
            textNode(
              "p",
              `Retry available after ${new Date(r.nextAttemptAt).toLocaleString()}. Use Check access to refresh this log.`,
              "note",
            ),
          );
      }
      if (
        r.state === "blocked" &&
        [
          "INVALID_REQUEST",
          "INVALID_PHOTO",
          "PHOTO_CONTENT_MISMATCH",
          "ROOM_NOT_IN_PROJECT",
        ].includes(r.reason)
      ) {
        const copy = textNode("button", "Create corrected copy");
        copy.type = "button";
        copy.dataset.action = "correct";
        copy.disabled = true;
        copy.title =
          "Corrected copies and new IDs are not permitted in this one-record test.";
        actions.append(copy);
      }
      item.append(actions);
      fragment.append(item);
    }
    $("queue").replaceChildren(fragment);
    controls();
  } catch {
    storageReady = false;
    sendRequested = false;
    dispatcher.stop();
    showError(
      "Local photo storage is unavailable. Saving and delivery are disabled; allow this site's browser storage and check access again.",
    );
    controls();
  }
}
function setRoomOptions() {
  const selected = $("room").value;
  $("room").replaceChildren(textNode("option", "No room selected"));
  $("room").firstChild.value = "";
  for (const room of rooms) {
    const option = textNode(
      "option",
      `${room.name} · ${room.reference}${room.floor ? ` · ${room.floor}` : ""}${room.roomNumber ? ` / ${room.roomNumber}` : ""}`,
    );
    option.value = room.reference;
    $("room").append(option);
  }
  $("room").value = rooms.some((r) => r.reference === selected) ? selected : "";
}
async function loadRooms(projectId, version) {
  const result = await request(
    `/api/capture-pilot/projects/${encodeURIComponent(projectId)}/rooms`,
  );
  if (version !== generation || projectId !== approvedProjectId) return;
  if (
    result.projectId !== projectId ||
    !Array.isArray(result.rooms) ||
    result.rooms.some(
      (r) =>
        !r ||
        typeof r.reference !== "string" ||
        !r.reference ||
        typeof r.name !== "string" ||
        typeof r.floor !== "string" ||
        typeof r.roomNumber !== "string",
    ) ||
    new Set(result.rooms.map((r) => r.reference)).size !== result.rooms.length
  )
    throw new CaptureError(0, "INVALID_RESPONSE");
  rooms = result.rooms;
  roomsReady = true;
  setRoomOptions();
}
async function reloadRooms() {
  if (!connected || !navigator.onLine) {
    showError("Go online and check access before reloading room references.");
    return;
  }
  roomsReady = false;
  rooms = [];
  setRoomOptions();
  try {
    await loadRooms(approvedProjectId, generation);
  } catch (error) {
    if (pilotDisabled(error)) {
      pauseAccess(error.code);
      return;
    }
    if (error.status === 401 || error.status === 403) pauseAccess();
    showError(
      "Room references could not be loaded. Retry Reload rooms; no room will be invented.",
    );
  }
}
async function checkAccess() {
  if (busy) return;
  const version = ++generation;
  busy = true;
  sendRequested = false;
  connected = false;
  dispatcher.stop();
  controls();
  showError();
  $("connection-message").textContent =
    "Checking server-approved capture access…";
  try {
    // Cookie/CSRF bootstrap MUST happen before any pilot request.
    const auth = await request("/api/auth/archidoc/status");
    if (version !== generation) return;
    if (typeof auth.csrfToken !== "string" || !auth.csrfToken)
      throw new CaptureError(0, "INVALID_RESPONSE");
    csrf = auth.csrfToken;
    const status = await request("/api/capture-pilot/status");
    if (version !== generation) return;
    enabled = status.enabled === true;
    dispatchEnabled = status.dispatchEnabled === true;
    if (
      status.testLocalId !== null &&
      status.testLocalId !== undefined &&
      (typeof status.testLocalId !== "string" || !UUID.test(status.testLocalId))
    ) {
      testLocalId = null;
      throw new CaptureError(0, "INVALID_RESPONSE");
    }
    testLocalId = status.testLocalId || null;
    if (!enabled) {
      approvedProjectId = "";
      rooms = [];
      roomsReady = false;
      setRoomOptions();
      $("project").replaceChildren(
        textNode("strong", "Capture is unavailable"),
        textNode(
          "p",
          "This server has not enabled the photo pilot. Existing local records are retained.",
        ),
      );
      $("connection-message").textContent =
        "Photo capture is paused on this server. No connection or delivery will be started.";
      return;
    }
    if (status.connected !== true || consentRequired) {
      // Do not infer write consent from rooms or other existing sessions.
      $("connection-message").textContent =
        "Explicit capture consent is required. Connect to approve photo evidence for the server-approved project.";
      if (!approvedProjectId)
        $("project").replaceChildren(
          textNode("strong", "One approved project"),
          textNode(
            "p",
            "Your project will appear after capture consent is verified.",
          ),
        );
      return;
    }
    if (
      typeof status.projectId !== "string" ||
      !status.projectId ||
      status.projectId.length > 200
    )
      throw new CaptureError(0, "INVALID_RESPONSE");
    const result = await request(
      `/api/capture-pilot/projects/${encodeURIComponent(status.projectId)}`,
    );
    if (version !== generation) return;
    const p = result.project;
    if (
      !p ||
      p.id !== status.projectId ||
      ["name", "location", "status", "clientName"].some(
        (k) => typeof p[k] !== "string",
      )
    )
      throw new CaptureError(0, "INVALID_RESPONSE");
    if (approvedProjectId !== p.id) {
      rooms = [];
      roomsReady = false;
      setRoomOptions();
      resetPhoto();
    }
    approvedProjectId = p.id;
    $("project").replaceChildren(
      textNode("div", "Approved project", "eyebrow"),
      textNode("strong", p.name),
      textNode(
        "p",
        [p.location, p.clientName, p.status].filter(Boolean).join(" · "),
      ),
    );
    connected = true;
    try {
      await loadRooms(approvedProjectId, version);
    } catch (error) {
      if (pilotDisabled(error)) {
        pauseAccess(error.code);
        return;
      }
      if (error.status === 401 || error.status === 403) {
        pauseAccess();
        return;
      }
      showError(
        "Room references could not be read. Capture without a room, or explicitly reload rooms.",
      );
    }
    if (version !== generation) return;
    $("connection-message").textContent = dispatchEnabled
      ? "Capture access verified. Save the one configured test locally, then deliberately choose Send this test. Nothing is sent by opening this page or checking access."
      : "Capture access verified; delivery remains disabled. Records can be saved locally, but no queued photo will be uploaded or submitted.";
    $("dispatcher-message").textContent = dispatcher.supported()
      ? "Delivery is waiting for your explicit Send this test action. Other records remain paused and retained."
      : "";
  } catch (error) {
    if (version !== generation) return;
    if (pilotDisabled(error)) {
      pauseAccess(error.code);
      return;
    }
    connected = false;
    if (error.status === 401 || error.status === 403) {
      consentRequired = true;
      $("connection-message").textContent =
        "Capture access is paused. Explicitly reconnect to approve capture; saved records are retained.";
    } else {
      $("connection-message").textContent = navigator.onLine
        ? "Capture access could not be checked. Retry Check access. No new authorization will start automatically."
        : "Offline. Previously approved captures can be saved here, but delivery is paused. Check access when online.";
    }
    if (!approvedProjectId)
      $("project").replaceChildren(
        textNode("strong", "Project access not yet verified"),
        textNode(
          "p",
          "Check access to try again. No photo will be sent until the approved project is verified.",
        ),
      );
  } finally {
    busy = false;
    controls();
    await renderQueue();
  }
}

$("refresh").onclick = () => {
  void checkAccess();
};
$("reload-rooms").onclick = () => {
  void reloadRooms();
};
$("connect").onclick = async () => {
  if (busy || !enabled || connected || !csrf) return;
  busy = true;
  sendRequested = false;
  controls();
  dispatcher.stop();
  showError();
  try {
    const auth = await request("/api/auth/archidoc/status");
    if (typeof auth.csrfToken !== "string" || !auth.csrfToken)
      throw new CaptureError(0);
    csrf = auth.csrfToken;
    const result = await request("/api/auth/archidoc/capture/start", {});
    let url;
    try {
      url = new URL(result.authorizationUrl);
    } catch {
      throw new CaptureError(0);
    }
    if (
      url.origin !== "https://archiouvro.com" ||
      url.pathname !== "/oauth/authorize" ||
      url.username ||
      url.password ||
      url.hash ||
      new Set(url.searchParams.keys()).size !==
        [...url.searchParams.keys()].length
    )
      throw new CaptureError(0);
    // Authorization URL lives only in this function; never rendered, logged or stored.
    window.location.assign(url.href);
  } catch (error) {
    if (pilotDisabled(error)) {
      pauseAccess(error.code);
      return;
    }
    showError(
      "Capture consent could not be started safely. Check access, then try connecting again.",
    );
  } finally {
    busy = false;
    controls();
  }
};
$("logout").onclick = async () => {
  if (busy || !csrf) return;
  busy = true;
  sendRequested = false;
  ++generation;
  dispatcher.stop();
  controls();
  try {
    // Wait for any in-flight dispatch before clearing the session.
    const logout = () => request("/api/auth/archidoc/logout", {});
    if (dispatcher.supported())
      await navigator.locks.request("ouvro-capture-photo-dispatch-v1", logout);
    else await logout();
    connected = false;
    approvedProjectId = "";
    rooms = [];
    roomsReady = false;
    setRoomOptions();
    resetPhoto();
    consentRequired = true;
    dispatcher.disconnect();
    $("project").replaceChildren(
      textNode("strong", "Disconnected"),
      textNode(
        "p",
        "Saved records stay in this browser. Connect explicitly to approve capture again.",
      ),
    );
    $("connection-message").textContent =
      "Browser session disconnected. Local records have not been removed; remote revocation may not be confirmed.";
  } catch {
    showError(
      "Disconnect could not be confirmed. Sending remains paused. Retry disconnect to clear the browser session.",
    );
    connected = false;
  } finally {
    busy = false;
    controls();
    await renderQueue();
  }
};
$("location-detail").oninput = validateLocation;
$("room").onchange = validateLocation;

$("send-test").onclick = async () => {
  if (!canSendTest() || sendRequested) return;
  const version = generation;
  const configuredId = testLocalId;
  try {
    // Re-read storage before enabling dispatch: never rely on a stale card.
    const records = await listRecords();
    if (version !== generation || configuredId !== testLocalId) return;
    testRecord = records.find((r) => r.localId === testLocalId) || null;
    if (!canSendTest()) {
      await renderQueue();
      return;
    }
    if (
      !confirm(
        `Send this one test to ARCHIDOC?\nID: ${testLocalId}\nThis creates a real défaut record with its photo in the approved project. A received response does not verify the photo, classification or location; check them in ARCHIDOC.`,
      )
    )
      return;
    sendRequested = true;
    controls();
    $("dispatcher-message").textContent =
      "Sending explicitly authorized for this test in this tab only. Other records remain paused.";
    if (testRecord.state === "retry") await dispatcher.retry(testLocalId);
    else dispatcher.kick();
    await renderQueue();
  } catch {
    sendRequested = false;
    dispatcher.stop();
    showError(
      "Could not safely start this test. It is retained; check access and try again.",
    );
    controls();
  }
};

function resetPhoto() {
  ++photoVersion;
  photo = null;
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = "";
  $("photo-preview").hidden = true;
  $("photo-preview").removeAttribute("src");
  $("photo").value = "";
  $("photo-status").textContent =
    "One non-sensitive JPEG only. Maximum 12 MiB and 20 million pixels.";
  controls();
}
let vendorPromise;
function loadHeic() {
  if (!vendorPromise)
    vendorPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/capture-pilot/assets/heic2any.js";
      script.onload = () =>
        typeof window.heic2any === "function"
          ? resolve(window.heic2any)
          : reject(new Error("Conversion unavailable"));
      script.onerror = () => {
        script.remove();
        vendorPromise = null;
        reject(new Error("Conversion unavailable"));
      };
      document.head.append(script);
    });
  return vendorPromise;
}
function ascii(bytes, offset, length) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}
function imageInfo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 255) break;
      let marker = bytes[++offset];
      while (marker === 255) marker = bytes[++offset];
      ++offset;
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > bytes.length) break;
      if (
        [
          192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207,
        ].includes(marker) &&
        size >= 7
      )
        return {
          type: "image/jpeg",
          width: view.getUint16(offset + 5),
          height: view.getUint16(offset + 3),
        };
      offset += size;
    }
  }
  if (
    bytes.length >= 24 &&
    bytes[0] === 137 &&
    ascii(bytes, 1, 3) === "PNG" &&
    ascii(bytes, 12, 4) === "IHDR"
  ) {
    for (let offset = 8; offset + 12 <= bytes.length; ) {
      const size = view.getUint32(offset);
      if (ascii(bytes, offset + 4, 4) === "acTL")
        throw new Error(
          "Animated images are not supported. Choose a single photograph.",
        );
      offset += size + 12;
    }
    return {
      type: "image/png",
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    let result;
    for (let offset = 12; offset + 8 <= bytes.length; ) {
      const name = ascii(bytes, offset, 4);
      const size = view.getUint32(offset + 4, true);
      const start = offset + 8;
      if (start + size > bytes.length) break;
      if (
        name === "ANIM" ||
        name === "ANMF" ||
        (name === "VP8X" && bytes[start] & 2)
      )
        throw new Error(
          "Animated WebP is not supported. Choose a single photograph.",
        );
      if (name === "VP8X" && size >= 10)
        result = {
          width:
            1 +
            bytes[start + 4] +
            (bytes[start + 5] << 8) +
            (bytes[start + 6] << 16),
          height:
            1 +
            bytes[start + 7] +
            (bytes[start + 8] << 8) +
            (bytes[start + 9] << 16),
        };
      if (!result && name === "VP8 " && size >= 10)
        result = {
          width: view.getUint16(start + 6, true) & 16383,
          height: view.getUint16(start + 8, true) & 16383,
        };
      if (!result && name === "VP8L" && size >= 5) {
        const bits = view.getUint32(start + 1, true);
        result = {
          width: (bits & 16383) + 1,
          height: ((bits >>> 14) & 16383) + 1,
        };
      }
      offset = start + size + (size & 1);
    }
    if (result) return { type: "image/webp", ...result };
  }
  throw new Error("Choose a decodable JPEG, PNG or static WebP photograph.");
}
function checkPixels(info) {
  if (!info.width || !info.height || info.width * info.height > 20000000)
    throw new Error(
      "This photograph exceeds 20 million pixels. Choose a smaller photograph.",
    );
}
function checkHeifPixels(bytes) {
  // Inspect HEIF spatial extents before invoking the memory-heavy decoder.
  // Reject containers whose dimensions cannot be proved, rather than guessing.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let found = false;
  const walk = (start, end, depth = 0) => {
    if (depth > 8)
      throw new Error("Choose a JPEG export of this HEIC photograph.");
    for (let offset = start; offset + 8 <= end; ) {
      let size = view.getUint32(offset);
      const type = ascii(bytes, offset + 4, 4);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end || view.getUint32(offset + 8) !== 0)
          throw new Error("Choose a JPEG export of this HEIC photograph.");
        size = view.getUint32(offset + 12);
        header = 16;
      } else if (size === 0) size = end - offset;
      if (size < header || offset + size > end)
        throw new Error("Choose a JPEG export of this HEIC photograph.");
      const content = offset + header;
      if (type === "ispe") {
        if (content + 12 > offset + size)
          throw new Error("Choose a JPEG export of this HEIC photograph.");
        checkPixels({
          width: view.getUint32(content + 4),
          height: view.getUint32(content + 8),
        });
        found = true;
      } else if (["meta", "iprp", "ipco"].includes(type)) {
        walk(content + (type === "meta" ? 4 : 0), offset + size, depth + 1);
      }
      offset += size;
    }
  };
  walk(0, bytes.length);
  if (!found)
    throw new Error(
      "Choose a JPEG export of this HEIC photograph. Its pixel dimensions could not be verified safely.",
    );
}
async function decode(blob) {
  if (typeof createImageBitmap === "function") return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      image: img,
      close() {},
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function preparePhoto(file) {
  if (!file.size || file.size > 12 * 1024 * 1024)
    throw new Error("Choose a photograph no larger than 12 MiB.");
  let blob = file;
  const inputBytes = new Uint8Array(await file.arrayBuffer());
  if (imageInfo(inputBytes).type !== "image/jpeg")
    throw new Error("Choose one non-sensitive JPEG for this controlled test.");
  const heic =
    ascii(inputBytes, 4, 4) === "ftyp" &&
    /heic|heix|hevc|hevx|mif1|msf1/.test(
      ascii(inputBytes, 8, Math.min(56, inputBytes.length - 8)),
    );
  if (heic) {
    checkHeifPixels(inputBytes);
    // HEIF is not browser-decodable everywhere. Ask the local converter for one still JPEG.
    const convert = await loadHeic();
    try {
      blob = await convert({
        blob: file,
        toType: "image/jpeg",
        quality: 0.88,
        multiple: false,
      });
    } catch {
      throw new Error(
        "HEIC conversion failed. Choose a JPEG export of this photograph.",
      );
    }
    if (!(blob instanceof Blob))
      throw new Error(
        "Choose one still HEIC photograph, not an image sequence.",
      );
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const info = imageInfo(bytes);
  checkPixels(info);
  blob = new Blob([bytes], { type: info.type });
  let bitmap;
  try {
    bitmap = await decode(blob);
    checkPixels(bitmap);
    if (bitmap.width * bitmap.height !== info.width * info.height)
      throw new Error("Image dimensions could not be verified.");
    if (heic || blob.size > 12 * 1024 * 1024) {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Local image conversion is unavailable.");
      ctx.fillStyle = "#fffdf5";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap.image || bitmap, 0, 0);
      blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.86),
      );
      canvas.width = canvas.height = 1;
    }
  } catch (error) {
    throw new Error(
      error.message?.startsWith("Image dimensions")
        ? error.message
        : "This photograph could not be decoded within the photo limits. Choose another photograph.",
    );
  } finally {
    bitmap?.close();
  }
  if (!blob || !blob.size || blob.size > 12 * 1024 * 1024)
    throw new Error(
      "The final photograph exceeds 12 MiB. Choose a smaller image.",
    );
  const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  const sha256 = [...new Uint8Array(hash)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
  return {
    blob,
    sha256,
    contentType: blob.type,
    fileName: `field-photo.${blob.type === "image/jpeg" ? "jpg" : blob.type === "image/png" ? "png" : "webp"}`,
  };
}
$("photo").onchange = async () => {
  const file = $("photo").files[0];
  photo = null;
  const version = ++photoVersion;
  controls();
  if (!file) {
    resetPhoto();
    return;
  }
  $("photo-status").textContent =
    "Checking photograph and calculating its exact-byte checksum…";
  try {
    const result = await preparePhoto(file);
    if (version !== photoVersion) return;
    photo = result;
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = URL.createObjectURL(result.blob);
    $("photo-preview").src = previewURL;
    $("photo-preview").hidden = false;
    $("photo-status").textContent =
      `Ready · ${(result.blob.size / 1024 / 1024).toFixed(2)} MiB · ${result.contentType.replace("image/", "").toUpperCase()}`;
  } catch (error) {
    if (version !== photoVersion) return;
    $("photo-preview").hidden = true;
    // Only locally authored photo-validation errors are rendered.
    const safe =
      /^(Choose |Animated |This photograph |The final photograph |HEIC conversion |Image dimensions |Local image )/.test(
        error.message || "",
      );
    $("photo-status").textContent = safe
      ? error.message
      : "Photo validation failed. Choose one non-sensitive JPEG.";
  } finally {
    if (version === photoVersion) controls();
  }
};
$("capture-form").onsubmit = async (event) => {
  event.preventDefault();
  if (!$("non-sensitive").checked) {
    $("form-message").textContent =
      "Confirm that the JPEG contains no sensitive information before saving.";
    return;
  }
  if (
    busy ||
    !approvedProjectId ||
    !enabled ||
    !storageReady ||
    !testLocalId ||
    testRecord ||
    !photo ||
    !crypto.subtle
  )
    return;
  let manualTitle = $("title").value.trim();
  while (manualTitle === "TEST —" || manualTitle.startsWith("TEST — ")) {
    manualTitle =
      manualTitle === "TEST —"
        ? ""
        : manualTitle.slice("TEST — ".length).trim();
  }
  if (!manualTitle) {
    $("form-message").textContent =
      "Enter a manual title after the TEST — prefix.";
    $("title").focus();
    return;
  }
  const title = `TEST — ${manualTitle}`;
  if (title.length > 240) {
    $("form-message").textContent =
      "Title including the TEST — prefix must be at most 240 characters.";
    $("title").focus();
    return;
  }
  const reference = $("room").value;
  if (
    reference &&
    (!roomsReady || !rooms.some((r) => r.reference === reference))
  ) {
    $("form-message").textContent =
      "Reload rooms and choose an exact approved room reference.";
    return;
  }
  if (!validateLocation()) {
    $("location-detail").focus();
    return;
  }
  if (
    dispatchEnabled &&
    !confirm(
      "This test is intended to create a real ARCHIDOC défaut record with one photo in the approved project. Save it locally now? Nothing will be sent until you separately choose Send this test.",
    )
  )
    return;
  const location = locationValue();
  const localId = testLocalId;
  const projectId = approvedProjectId;
  const version = generation;
  const fields = {
    localId,
    type: "defaut",
    title,
    severity: $("severity").value,
    capturedAt: new Date().toISOString(),
  };
  if ($("description").value.trim())
    fields.description = $("description").value.trim();
  if ($("contractor").value.trim())
    fields.contractorName = $("contractor").value.trim();
  if (location) fields.location = location;
  busy = true;
  sendRequested = false;
  dispatcher.stop();
  controls();
  try {
    // Protect an existing configured ID, including records restored after reload
    // or created by another tab. saveRecord also uses atomic add, never put.
    const existing = (await listRecords()).find((r) => r.localId === localId);
    if (existing) {
      testRecord = existing;
      $("form-message").textContent =
        "This configured test ID is already retained. It cannot be overwritten or corrected into another record.";
      return;
    }
    if (
      version !== generation ||
      localId !== testLocalId ||
      projectId !== approvedProjectId ||
      !enabled
    )
      return;
    await saveRecord({
      ...photo,
      localId,
      projectId,
      fields,
      stage: "upload",
      state: "queued",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: Date.now(),
    });
    $("capture-form").reset();
    resetPhoto();
    $("form-message").textContent = dispatchEnabled
      ? `Test ${localId} saved locally only. Choose Send this test to create the real ARCHIDOC record. No other records will be sent.`
      : `Test ${localId} saved locally only. Delivery is disabled; no photo will be uploaded or submitted.`;
    validateLocation();
    dispatcher.notify();
  } catch {
    $("form-message").textContent =
      "Could not save locally. Nothing was sent. Keep the form and retry after checking browser storage.";
  } finally {
    busy = false;
    controls();
    await renderQueue();
  }
};
window.addEventListener("offline", () => {
  sendRequested = false;
  dispatcher.stop();
  controls();
  $("dispatcher-message").textContent =
    "Offline: delivery is paused. Approved project captures can still be saved to this browser.";
});
window.addEventListener("online", () => {
  sendRequested = false;
  controls();
  $("dispatcher-message").textContent =
    connected && dispatchEnabled
      ? "Back online. Nothing resumes automatically. Deliberately choose Send this test to continue."
      : "Back online. Check access or reconnect explicitly; authorization never refreshes automatically.";
  void renderQueue();
});
controls();
if (!crypto.subtle) {
  showError(
    "Safe photo capture needs a secure browser with checksum support. Use HTTPS in a current browser; no photo can be saved here yet.",
  );
}
void renderQueue();
void checkAccess();
