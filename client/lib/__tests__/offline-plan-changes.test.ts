import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const lib = (name: string) =>
  pathToFileURL(path.resolve(__dirname, "..", name)).href;

const storage = new Map<string, string>();
const uploads: string[] = [];
let nextObject = 0;
type Reply = { status: number; body: Record<string, unknown> };
let submitReplies: Reply[] = [];
const submitted: Record<string, unknown>[] = [];
let uploadUrlFailures = 0;
const uploadUrlRequests: Record<string, unknown>[] = [];
const uploadTypes: string[] = [];

mock.module("react-native", { namedExports: { Platform: { OS: "ios" } } });
mock.module("@react-native-async-storage/async-storage", {
  defaultExport: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
  },
});
mock.module("expo-file-system/legacy", {
  namedExports: {
    documentDirectory: "file:///doc/",
    getInfoAsync: async (uri: string) => ({
      exists: true,
      isDirectory: uri.endsWith("/"),
      size: 1000,
    }),
    makeDirectoryAsync: async () => {},
    copyAsync: async () => {},
    deleteAsync: async () => {},
  },
});
mock.module("@react-native-community/netinfo", {
  defaultExport: {
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: true }),
  },
});
mock.module(lib("capture-dispatch-policy.ts"), {
  namedExports: { legacyCaptureDispatchAllowed: async () => true },
});
mock.module(lib("upload-local-media.ts"), {
  namedExports: {
    uploadLocalMedia: async (_url: string, uri: string, type: string) => {
      uploads.push(uri);
      uploadTypes.push(type);
    },
  },
});
mock.module(lib("client-version.ts"), {
  namedExports: { clientVersionHeaders: () => ({}) },
});
mock.module(lib("query-client.ts"), {
  namedExports: { getApiUrl: () => "http://ouvro.test" },
});

(globalThis as { __DEV__?: boolean }).__DEV__ = false;
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  if (url.endsWith("/api/uploads/request-url")) {
    if (uploadUrlFailures > 0) {
      uploadUrlFailures -= 1;
      return json(503, { error: "down" });
    }
    uploadUrlRequests.push(JSON.parse(String(init?.body)));
    nextObject += 1;
    return json(200, {
      uploadURL: `https://storage.test/${nextObject}`,
      objectPath: `/objects/${nextObject}`,
    });
  }
  if (url.endsWith("/api/plan-changes/submit")) {
    submitted.push(JSON.parse(String(init?.body)));
    const reply = submitReplies.shift() ?? {
      status: 200,
      body: { success: true, reference: "PC-0001", duplicate: false },
    };
    return json(reply.status, reply.body);
  }
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

type Mod = typeof import("../offline-plan-changes");
let OfflinePlanChangeService: Mod["OfflinePlanChangeService"];
before(async () => {
  ({ OfflinePlanChangeService } = (await import(
    lib("offline-plan-changes.ts")
  )) as Mod);
});

beforeEach(() => {
  storage.clear();
  uploads.length = 0;
  uploadTypes.length = 0;
  uploadUrlRequests.length = 0;
  submitted.length = 0;
  submitReplies = [];
  uploadUrlFailures = 0;
  nextObject = 0;
});

const photo = (n: number) => ({
  uri: `file:///tmp/p${n}.jpg`,
  mimeType: "image/jpeg",
  fileName: `p${n}.jpg`,
});

async function settle(service: InstanceType<Mod["OfflinePlanChangeService"]>) {
  // addCapture starts a background run; wait for it before asserting.
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 5));
    if (!(service as unknown as { isSyncing: boolean }).isSyncing) return;
  }
}

test("uploads photos, sends the documented payload and records the reference", async () => {
  const s = new OfflinePlanChangeService();
  const id = await s.addCapture({
    projectId: "proj-1",
    projectName: "Projet",
    title: "  Cloison  ",
    room: "Cuisine",
    media: [photo(1), photo(2)],
  });
  await settle(s);
  assert.equal(uploads.length, 2);
  assert.equal(submitted.length, 1);
  const body = submitted[0] as Record<string, unknown>;
  assert.equal(body.localId, id);
  assert.equal(body.projectId, "proj-1");
  assert.equal(body.title, "Cloison");
  assert.equal(body.room, "Cuisine");
  assert.equal(body.description, undefined);
  assert.deepEqual(body.media, [
    { objectPath: "/objects/1", fileName: "p1.jpg", mimeType: "image/jpeg" },
    { objectPath: "/objects/2", fileName: "p2.jpg", mimeType: "image/jpeg" },
  ]);
  const c = s.getCapture(id)!;
  assert.equal(c.syncState, "complete");
  assert.equal(c.reference, "PC-0001");
});

test("rejects empty captures, too many photos and unsupported formats", async () => {
  const s = new OfflinePlanChangeService();
  await assert.rejects(
    s.addCapture({ projectId: "p", projectName: "P", media: [] }),
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      media: Array.from({ length: 11 }, (_, i) => photo(i)),
    }),
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      media: [{ uri: "file:///a.gif", mimeType: "image/gif" }],
    }),
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      media: [{ ...photo(1), fileSize: 21 * 1024 * 1024 }],
    }),
  );
  assert.equal(s.getCaptures().length, 0);
});

test("server errors keep the capture queued, retries reuse localId and keep FIFO order", async () => {
  const s = new OfflinePlanChangeService();
  submitReplies = [{ status: 503, body: { success: false, error: "down" } }];
  const first = await s.addCapture({
    projectId: "p",
    projectName: "P",
    title: "first",
    media: [photo(1)],
  });
  await settle(s);
  assert.equal(s.getCapture(first)!.syncState, "pending");
  const second = await s.addCapture({
    projectId: "p",
    projectName: "P",
    description: "second",
    media: [],
  });
  await settle(s);
  // First is retried before second; its photo is not uploaded again.
  assert.deepEqual(
    submitted.map((b) => b.localId),
    [first, first, second],
  );
  assert.equal(uploads.length, 1);
  assert.equal(s.getCapture(first)!.syncState, "complete");
  assert.equal(s.getCapture(second)!.syncState, "complete");
});

test("a transient failure blocks later captures instead of letting them overtake", async () => {
  const s = new OfflinePlanChangeService();
  uploadUrlFailures = 5;
  const first = await s.addCapture({
    projectId: "p",
    projectName: "P",
    media: [photo(1)],
  });
  await settle(s);
  await s.addCapture({ projectId: "p", projectName: "P", title: "second" });
  await settle(s);
  assert.equal(submitted.length, 0);
  assert.equal(s.getCapture(first)!.syncState, "pending");
});

test("400, 401 and 404 stop automatic retries; manual retry keeps localId", async () => {
  for (const reply of [
    { status: 400, body: { success: false, code: "REJECTED", error: "Non" } },
    { status: 401, body: { success: false, error: "Unauthorized" } },
    {
      status: 404,
      body: { success: false, code: "PROJECT_NOT_FOUND", error: "x" },
    },
  ]) {
    submitted.length = 0;
    const s = new OfflinePlanChangeService();
    submitReplies = [reply];
    const id = await s.addCapture({
      projectId: "p",
      projectName: "P",
      title: "t",
    });
    await settle(s);
    const c = s.getCapture(id)!;
    assert.equal(c.syncState, "failed", String(reply.status));
    assert.ok(c.lastSyncError);
    await s.syncAllPending();
    assert.equal(submitted.length, 1, "no automatic resend");
    await s.retryCapture(id);
    await settle(s);
    assert.equal(submitted.length, 2);
    assert.equal(submitted[1].localId, id);
    assert.equal(s.getCapture(id)!.syncState, "complete");
  }
});

test("422 PHOTO_NOT_FOUND (legacy) re-uploads only that photo and resends", async () => {
  const s = new OfflinePlanChangeService();
  submitReplies = [
    {
      status: 422,
      body: {
        success: false,
        code: "PHOTO_NOT_FOUND",
        error: "missing",
        missingObjectPaths: ["/objects/2"],
      },
    },
  ];
  const id = await s.addCapture({
    projectId: "p",
    projectName: "P",
    media: [photo(1), photo(2)],
  });
  await settle(s);
  assert.equal(uploads.length, 3);
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].localId, id);
  assert.deepEqual(
    (submitted[1].media as { objectPath: string }[]).map((p) => p.objectPath),
    ["/objects/1", "/objects/3"],
  );
  assert.equal(s.getCapture(id)!.syncState, "complete");
});

test("200 duplicate counts as sent", async () => {
  const s = new OfflinePlanChangeService();
  submitReplies = [
    {
      status: 200,
      body: { success: true, duplicate: true, reference: "PC-0009" },
    },
  ];
  const id = await s.addCapture({
    projectId: "p",
    projectName: "P",
    title: "t",
  });
  await settle(s);
  const c = s.getCapture(id)!;
  assert.equal(c.syncState, "complete");
  assert.equal(c.duplicate, true);
  assert.equal(c.reference, "PC-0009");
});

const video = (n: number, fileSize?: number) => ({
  uri: `file:///tmp/v${n}.mov`,
  mimeType: "video/quicktime",
  fileName: `v${n}.mov`,
  ...(fileSize ? { fileSize } : {}),
});

test("videos upload with their real Content-Type and are sent in media", async () => {
  const s = new OfflinePlanChangeService();
  const id = await s.addCapture({
    projectId: "p",
    projectName: "P",
    media: [photo(1), video(1)],
  });
  await settle(s);
  assert.deepEqual(uploadTypes, ["image/jpeg", "video/quicktime"]);
  assert.deepEqual(uploadUrlRequests[1], {
    name: "v1.mov",
    size: 1000,
    contentType: "video/quicktime",
  });
  assert.deepEqual(submitted[0].media, [
    { objectPath: "/objects/1", fileName: "p1.jpg", mimeType: "image/jpeg" },
    {
      objectPath: "/objects/2",
      fileName: "v1.mov",
      mimeType: "video/quicktime",
    },
  ]);
  assert.equal(submitted[0].photos, undefined);
  assert.equal(s.getCapture(id)!.syncState, "complete");
});

test("videos up to 100 MB are accepted, larger ones are refused before queueing", async () => {
  const s = new OfflinePlanChangeService();
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      media: [video(1, 101 * 1024 * 1024)],
    }),
    /100 Mo/,
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      media: [{ uri: "file:///a.webm", mimeType: "video/webm" }],
    }),
  );
  await s.addCapture({
    projectId: "p",
    projectName: "P",
    media: [video(2, 90 * 1024 * 1024)],
  });
  await settle(s);
  assert.equal(submitted.length, 1);
});

test("422 MEDIA_NOT_FOUND re-uploads that video and resends with the same localId", async () => {
  const s = new OfflinePlanChangeService();
  submitReplies = [
    {
      status: 422,
      body: {
        success: false,
        code: "MEDIA_NOT_FOUND",
        error: "missing",
        missingObjectPaths: ["/objects/2"],
      },
    },
  ];
  const id = await s.addCapture({
    projectId: "p",
    projectName: "P",
    media: [photo(1), video(1)],
  });
  await settle(s);
  assert.equal(uploads.length, 3);
  assert.equal(uploads[2], uploads[1]);
  assert.deepEqual(
    submitted.map((b) => b.localId),
    [id, id],
  );
  assert.deepEqual(
    (submitted[1].media as { objectPath: string }[]).map((p) => p.objectPath),
    ["/objects/1", "/objects/3"],
  );
  assert.equal(s.getCapture(id)!.syncState, "complete");
});

test("a 400 'larger than' is shown as too large and never retried automatically", async () => {
  const s = new OfflinePlanChangeService();
  submitReplies = [
    {
      status: 400,
      body: {
        success: false,
        code: "FILE_TOO_LARGE",
        error: "File is larger than 100 MB",
      },
    },
  ];
  const id = await s.addCapture({
    projectId: "p",
    projectName: "P",
    media: [video(1)],
  });
  await settle(s);
  const c = s.getCapture(id)!;
  assert.equal(c.syncState, "failed");
  assert.match(c.lastSyncError!, /trop volumineux/);
  await s.syncAllPending();
  assert.equal(submitted.length, 1);
});

test("captures queued by older builds with a photos field are migrated to media", async () => {
  const now = new Date().toISOString();
  storage.set(
    "ouvro_pending_plan_changes",
    JSON.stringify([
      {
        localId: "pc_old",
        projectId: "p",
        projectName: "P",
        photos: [
          {
            localUri: "file:///doc/old.jpg",
            fileName: "old.jpg",
            mimeType: "image/jpeg",
            uploaded: false,
          },
        ],
        capturedAt: now,
        capturedBy: "OUVRO Field User",
        syncState: "pending",
        createdAt: now,
        modifiedAt: now,
        retryCount: 0,
      },
    ]),
  );
  const s = new OfflinePlanChangeService();
  await s.initialize();
  await settle(s);
  s.destroy();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].localId, "pc_old");
  assert.deepEqual(submitted[0].media, [
    { objectPath: "/objects/1", fileName: "old.jpg", mimeType: "image/jpeg" },
  ]);
});
