import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

(globalThis as any).__DEV__ = false;
mock.module("react-native", { namedExports: { Platform: { OS: "web" } } });
// Upload tests do not exercise the unrelated native DQE persistence adapter.
// Its cold-start/offline behaviour has dedicated project-dqe-cache coverage.
mock.module(
  pathToFileURL(path.resolve(__dirname, "../project-dqe-cache.ts")).href,
  {
    namedExports: { projectDQECache: {} },
  },
);
mock.module(pathToFileURL(path.resolve(__dirname, "../query-client.ts")).href, {
  namedExports: { getApiUrl: () => "https://ouvro.invalid" },
});

test("optional delegated upload preparation changes neither existing callers nor storage credentials", async () => {
  const { requestUploadUrl, uploadFileToSignedUrl } = await import(
    "../archidoc-api"
  );
  const requests: { url: string; init?: RequestInit }[] = [];
  const mocked = mock.method(
    globalThis,
    "fetch",
    async (url: any, init?: RequestInit) => {
      requests.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          uploadURL: "https://storage.invalid/signed-fixture",
          objectPath: "fixture/photo",
        }),
        { status: 200 },
      );
    },
  );
  try {
    await requestUploadUrl("photo.jpg", "image/jpeg", 4);
    assert.deepEqual(JSON.parse(requests[0].init!.body as string), {
      name: "photo.jpg",
      contentType: "image/jpeg",
      size: 4,
    });
    assert.equal(
      new Headers(requests[0].init!.headers).has("Authorization"),
      false,
    );
    const result = await requestUploadUrl("photo.jpg", "image/jpeg", 4, {
      projectId: "p",
      headers: { Authorization: "Bearer fixture-access" },
    });
    const request = requests[1];
    assert.equal(request.url, "https://ouvro.invalid/api/uploads/request-url");
    assert.equal(
      new Headers(request.init!.headers).get("Authorization"),
      "Bearer fixture-access",
    );
    assert.deepEqual(JSON.parse(request.init!.body as string), {
      name: "photo.jpg",
      contentType: "image/jpeg",
      size: 4,
      projectId: "p",
    });
    await uploadFileToSignedUrl(
      result.uploadURL,
      new Blob(["test"]),
      "image/jpeg",
    );
    const storage = requests[2];
    assert.equal(storage.url, "https://storage.invalid/signed-fixture");
    assert.equal(storage.init!.method, "PUT");
    const storageHeaders = new Headers(storage.init!.headers);
    assert.equal(storageHeaders.has("Authorization"), false);
    assert.equal(storageHeaders.has("X-OUVRO-API-Key"), false);
    assert.equal(storageHeaders.has("X-CSRF-Token"), false);
    assert.equal(storageHeaders.get("Content-Type"), "image/jpeg");
    await assert.rejects(
      requestUploadUrl("photo.jpg", "image/jpeg", 4, {
        projectId: "",
        headers: {},
      }),
      /Project/,
    );
    assert.equal(requests.length, 3);
  } finally {
    mocked.mock.restore();
  }
});
