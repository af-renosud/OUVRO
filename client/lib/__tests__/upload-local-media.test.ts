import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const platform = { OS: "ios" };
let status = 200;
const calls: unknown[][] = [];
mock.module("react-native", { namedExports: { Platform: platform } });
mock.module("expo-file-system/legacy", {
  namedExports: {
    FileSystemUploadType: { BINARY_CONTENT: 0 },
    FileSystemSessionType: { FOREGROUND: 1 },
    uploadAsync: async (...args: unknown[]) => {
      calls.push(args);
      return { status, body: "private storage response" };
    },
  },
});
const webCalls: unknown[][] = [];
mock.module(pathToFileURL(path.resolve(__dirname, "../archidoc-api.ts")).href, {
  namedExports: {
    uploadFileToSignedUrl: async (...args: unknown[]) => {
      webCalls.push(args);
    },
  },
});

test("native media uses foreground binary PUT; web retains Blob upload", async () => {
  const { uploadLocalMedia } = await import("../upload-local-media");
  const fetchMock = mock.method(
    globalThis,
    "fetch",
    async () => new Response("photo"),
  );
  for (const os of ["ios", "android"]) {
    platform.OS = os;
    for (const mime of ["image/jpeg", "video/mp4", "audio/mpeg"]) {
      await uploadLocalMedia(
        "https://storage.invalid/signed",
        "file:///media",
        mime,
      );
      assert.deepEqual(calls.at(-1), [
        "https://storage.invalid/signed",
        "file:///media",
        {
          httpMethod: "PUT",
          uploadType: 0,
          sessionType: 1,
          headers: { "Content-Type": mime },
        },
      ]);
    }
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  status = 403;
  await assert.rejects(
    uploadLocalMedia(
      "https://storage.invalid/signed",
      "file:///media",
      "image/jpeg",
    ),
    { message: "Attachment upload failed (403)" },
  );
  platform.OS = "web";
  await uploadLocalMedia(
    "https://storage.invalid/signed",
    "blob:photo",
    "image/jpeg",
  );
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(webCalls.length, 1);
  assert.equal(await (webCalls[0][1] as Blob).text(), "photo");
  mock.restoreAll();
});
