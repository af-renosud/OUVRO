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
    uploadLocalMedia: async (_url: string, uri: string) => {
      uploads.push(uri);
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
    photos: [photo(1), photo(2)],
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
  assert.deepEqual(body.photos, [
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
    s.addCapture({ projectId: "p", projectName: "P", photos: [] }),
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      photos: Array.from({ length: 11 }, (_, i) => photo(i)),
    }),
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      photos: [{ uri: "file:///a.gif", mimeType: "image/gif" }],
    }),
  );
  await assert.rejects(
    s.addCapture({
      projectId: "p",
      projectName: "P",
      photos: [{ ...photo(1), fileSize: 21 * 1024 * 1024 }],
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
    photos: [photo(1)],
  });
  await settle(s);
  assert.equal(s.getCapture(first)!.syncState, "pending");
  const second = await s.addCapture({
    projectId: "p",
    projectName: "P",
    description: "second",
    photos: [],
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
    photos: [photo(1)],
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

test("422 PHOTO_NOT_FOUND re-uploads only that photo and resends", async () => {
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
    photos: [photo(1), photo(2)],
  });
  await settle(s);
  assert.equal(uploads.length, 3);
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].localId, id);
  assert.deepEqual(
    (submitted[1].photos as { objectPath: string }[]).map((p) => p.objectPath),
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
