import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
import type { SnagSubmitParams, PendingSnagCapture } from "../archidoc-types";

const lib = (name: string) =>
  pathToFileURL(path.resolve(__dirname, "..", name)).href;
const storage = new Map<string, string>();
let uploads = 0;
let allowed = true;
let writeAllowed = true;
const writeChecks: string[] = [];
let rejectOnce = false;
const submitted: SnagSubmitParams[] = [];
mock.module("@react-native-async-storage/async-storage", {
  defaultExport: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: async (key: string) => {
      storage.delete(key);
    },
  },
});
mock.module("expo-file-system/legacy", {
  namedExports: {
    documentDirectory: "file:///doc/",
    getInfoAsync: async (uri: string) => ({
      exists: true,
      isDirectory: uri.endsWith("/"),
      size: 32,
    }),
    makeDirectoryAsync: async () => {},
    copyAsync: async () => {},
    deleteAsync: async () => {},
  },
});
mock.module("@react-native-community/netinfo", {
  defaultExport: {
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: false }),
  },
});
mock.module(lib("capture-dispatch-policy.ts"), {
  namedExports: { legacyCaptureDispatchAllowed: async () => allowed },
});
mock.module(lib("upload-local-media.ts"), {
  namedExports: { uploadLocalMedia: async () => {} },
});
mock.module(lib("archidoc-auth.ts"), {
  namedExports: {
    normalWriteCredentials: async (projectId: string, subject: string) => {
      writeChecks.push(`${projectId}:${subject}`);
      if (!writeAllowed) throw new Error("WRITE_CONSENT_REQUIRED");
      return {
        projectId,
        subject,
        headers: { Authorization: "Bearer fixture" },
      };
    },
  },
});
mock.module(lib("query-client.ts"), {
  namedExports: { getApiUrl: () => "https://example.invalid" },
});
mock.module(lib("client-version.ts"), {
  namedExports: { clientVersionHeaders: () => ({}) },
});
class SubmitError extends Error {
  constructor(
    message: string,
    public httpStatus: number,
    public code?: string,
  ) {
    super(message);
  }
  get isPermanent() {
    return this.httpStatus >= 400 && this.httpStatus < 500;
  }
  get isFeatureDisabled() {
    return this.httpStatus === 503;
  }
}
mock.module(lib("archidoc-api.ts"), {
  namedExports: {
    SnagSubmitError: SubmitError,
    requestUploadUrl: async (name: string) => {
      uploads++;
      return {
        uploadURL: "https://example.invalid/upload",
        objectPath: `media/${name}`,
      };
    },
    uploadFileToSignedUrl: async () => {},
    submitSnagCapture: async (_base: string, params: SnagSubmitParams) => {
      submitted.push(structuredClone(params));
      if (rejectOnce) {
        rejectOnce = false;
        throw new SubmitError("Temporary fixture failure", 503);
      }
      return { archidocSnagId: "fixture-id", duplicate: true };
    },
  },
});

test("normal snag drafts preserve room/manual detail/media and validate before upload", async (t) => {
  const { OfflineSnagService } = await import("../offline-snags");
  mock.method(
    globalThis,
    "fetch",
    async () => new Response(new Blob(["fixture"])),
  );
  const room = {
    projectId: "p",
    reference: " RDC.01.Entrée ",
    name: "Entrée",
    floor: "RDC",
    roomNumber: "01",
  };
  const media = [
    {
      type: "photo" as const,
      uri: "file:///photo.jpg",
      mimeType: "image/jpeg",
    },
    {
      type: "video" as const,
      uri: "file:///video.mp4",
      mimeType: "video/mp4",
      durationSeconds: 8,
    },
    {
      type: "audio" as const,
      uri: "file:///audio.mp3",
      mimeType: "audio/mpeg",
      durationSeconds: 4,
    },
  ];
  for (const type of ["reserve", "defaut"] as const) {
    await t.test(
      `${type}: disk restore, media reuse and stable duplicate key`,
      async () => {
        storage.clear();
        submitted.length = 0;
        uploads = 0;
        allowed = true;
        const first = new OfflineSnagService();
        await first.initialize();
        const id = await first.addCapture({
          projectId: "p",
          projectName: "Fixture",
          type,
          title: "Fixture",
          roomSelection: room,
          location: " près de la porte ",
          media,
        });
        first.destroy();
        const restored = new OfflineSnagService();
        await restored.initialize();
        try {
          assert.deepEqual(restored.getCaptures()[0].roomSelection, room);
          assert.equal(
            restored.getCaptures()[0].location,
            " près de la porte ",
          );
          allowed = false;
          const before = storage.get("ouvro_pending_snags");
          await restored.syncAllPending();
          assert.equal(storage.get("ouvro_pending_snags"), before);
          assert.equal(uploads, 0);
          assert.equal(submitted.length, 0);
          allowed = true;
          rejectOnce = true;
          await restored.syncAllPending();
          assert.equal(restored.getCaptures()[0].syncState, "pending");
          await restored.syncAllPending();
          assert.equal(uploads, 3, "retry reuses all already uploaded media");
          assert.equal(submitted.length, 2);
          assert.ok(submitted.every((payload) => payload.localId === id));
          assert.deepEqual(submitted[0], submitted[1]);
          assert.deepEqual(submitted[1].roomSelection, room);
          assert.equal(submitted[1].location, " près de la porte ");
          assert.deepEqual(
            submitted[1].media.map((m) => m.mimeType),
            media.map((m) => m.mimeType),
          );
          assert.equal(restored.getCaptures()[0].duplicate, true);
          assert.equal(restored.getCaptures()[0].syncState, "complete");
        } finally {
          restored.destroy();
        }
      },
    );
  }
  for (const selection of [
    { projectId: "p", id: "old-room-id" },
    { ...room, projectId: "another-project" },
  ]) {
    await t.test(
      `invalid restored room: ${"id" in selection ? "legacy ID" : "wrong project"}`,
      async () => {
        uploads = 0;
        submitted.length = 0;
        const record = {
          localId: "retained",
          projectId: "p",
          roomSelection: selection,
          media: [
            {
              type: "photo",
              localUri: "file:///retained.jpg",
              mimeType: "image/jpeg",
              uploaded: false,
            },
          ],
          location: "manual detail",
          syncState: "pending",
          retryCount: 0,
        };
        storage.set("ouvro_pending_snags", JSON.stringify([record]));
        const service = new OfflineSnagService();
        await service.initialize();
        try {
          await service.syncAllPending();
          assert.equal(uploads, 0);
          assert.equal(submitted.length, 0);
          const retained: PendingSnagCapture = service.getCaptures()[0];
          assert.equal(retained.localId, "retained");
          assert.equal(retained.location, "manual detail");
          assert.deepEqual(retained.roomSelection, selection);
          assert.deepEqual(retained.media, record.media);
          assert.equal(
            retained.syncState,
            "id" in selection ? "pending" : "failed",
          );
          if ("id" in selection) assert.equal(retained.retryCount, 0);
        } finally {
          service.destroy();
        }
      },
    );
  }
  await t.test(
    "only new consent-bound records dispatch; old records and revoked grants stay untouched",
    async () => {
      storage.clear();
      uploads = 0;
      submitted.length = 0;
      allowed = false;
      writeAllowed = false;
      writeChecks.length = 0;
      const service = new OfflineSnagService();
      await service.initialize();
      try {
        await service.addCapture({
          projectId: "p",
          projectName: "Fixture",
          type: "reserve",
          title: "Old",
          media,
        });
        await service.addCapture({
          projectId: "p",
          projectName: "Fixture",
          type: "defaut",
          title: "New",
          media,
          normalWriteSubject: "user-a",
        });
        const before = storage.get("ouvro_pending_snags");
        await service.syncAllPending();
        assert.equal(storage.get("ouvro_pending_snags"), before);
        assert.equal(uploads, 0);
        writeAllowed = true;
        await service.syncAllPending();
        assert.equal(uploads, 3);
        assert.equal(submitted.length, 1);
        assert.equal(submitted[0].title, "New");
        assert.equal(
          service.getCaptures().find((c) => c.title === "Old")?.syncState,
          "pending",
        );
        assert.ok(writeChecks.every((c) => c === "p:user-a"));
      } finally {
        service.destroy();
      }
    },
  );
  await t.test(
    "attempted delegated records never replay via sync, retry, bulk retry or restart",
    async () => {
      storage.clear();
      uploads = 0;
      submitted.length = 0;
      allowed = false;
      writeAllowed = true;
      rejectOnce = true;
      const service = new OfflineSnagService();
      await service.initialize();
      let id = "";
      try {
        await service.addCapture({
          projectId: "p",
          projectName: "Fixture",
          type: "defaut",
          title: "Bounded test",
          media,
          normalWriteSubject: "user-a",
        });
        await service.syncAllPending();
        const capture = service.getCaptures()[0];
        id = capture.localId;
        assert.equal(capture.syncState, "failed");
        assert.ok(capture.lastSyncAttempt);
        assert.match(
          capture.lastSyncError!,
          /Envoi en pause.*Erreur serveur ARCHIDOC/,
        );
        assert.doesNotMatch(capture.lastSyncError!, /automatique/);
        await service.syncAllPending();
        await service.retryCapture(id);
        await service.retryAllFailed();
        assert.equal(submitted.length, 1);
        assert.equal(uploads, 3);
      } finally {
        service.destroy();
      }
      const restored = new OfflineSnagService();
      await restored.initialize();
      try {
        await restored.retryCapture(id);
        await restored.retryAllFailed();
        await restored.syncAllPending();
        assert.equal(submitted.length, 1);
        assert.equal(uploads, 3);
        assert.equal(restored.getCaptures()[0].syncState, "failed");
        assert.match(
          restored.getCaptures()[0].lastSyncError!,
          /Envoi en pause.*Erreur serveur ARCHIDOC/,
        );
      } finally {
        restored.destroy();
      }
    },
  );
  mock.restoreAll();
});
