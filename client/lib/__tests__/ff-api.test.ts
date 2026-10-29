import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  fetchFF,
  fetchFFFile,
  FFApiError,
  isHttpUrl,
  isRasterDataUrl,
} from "../ff-api";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
function mockResponse(
  value: unknown,
  status = 200,
  contentType = "application/json",
) {
  globalThis.fetch = async () =>
    new Response(typeof value === "string" ? value : JSON.stringify(value), {
      status,
      headers: { "content-type": contentType },
    });
}
test("accepts a genuine empty project, not a failed integration", async () => {
  mockResponse({
    version: 1,
    projectId: "p1",
    items: [],
    total: 0,
    pagination: null,
  });
  assert.equal((await fetchFF("p1")).items.length, 0);
});
test("HTML and malformed envelopes are unavailable integrations", async () => {
  mockResponse("<html>Not published</html>", 200, "text/html");
  await assert.rejects(
    fetchFF("p1"),
    (error: unknown) =>
      error instanceof FFApiError && error.kind === "integration",
  );
  mockResponse({ items: [] });
  await assert.rejects(fetchFF("p1"), FFApiError);
});
test("distinguishes missing, unconfigured and unsupported responses", async () => {
  for (const [status, kind] of [
    [404, "missing"],
    [503, "integration"],
    [401, "integration"],
    [422, "unsupported"],
    [500, "server"],
  ] as const) {
    mockResponse({}, status);
    await assert.rejects(
      fetchFF("p1"),
      (error: unknown) => error instanceof FFApiError && error.kind === kind,
    );
  }
});
test("nullable legacy fields are accepted; malformed files are rejected", async () => {
  const item = {
    id: 7,
    itemCategory: "FIXTURE",
    title: null,
    rooms: null,
    files: null,
    options: null,
    specification: null,
  };
  mockResponse({
    version: 1,
    projectId: "p1",
    items: [item],
    total: 1,
    pagination: null,
  });
  assert.equal((await fetchFF("p1")).items[0].title, null);
  mockResponse({
    version: 1,
    projectId: "p1",
    items: [{ ...item, files: [{}] }],
    total: 1,
    pagination: null,
  });
  await assert.rejects(fetchFF("p1"), FFApiError);
});
test("file requests encode IDs, include cookies, and resolve fresh on every open", async () => {
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    calls.push(String(input));
    assert.equal(init?.credentials, "include");
    assert.equal(init?.cache, "no-store");
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      undefined,
    );
    return new Response(
      JSON.stringify({
        id: "file/a",
        name: null,
        source: "managed",
        url: `https://files.example.test/image?access=${calls.length}`,
        expiresInSeconds: 300,
      }),
      { headers: { "content-type": "application/json" } },
    );
  };
  const first = await fetchFFFile("project/a", 8, "file/a");
  const second = await fetchFFFile("project/a", 8, "file/a");
  assert.notEqual(first.url, second.url);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /\/api\/ff\/project%2Fa\/items\/8\/files\/file%2Fa$/);
});
test("only raster inline images and HTTP(S) references are permitted", async () => {
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl("file:///private/document"), false);
  assert.equal(isHttpUrl("https://key@example.test/a"), false);
  assert.equal(isHttpUrl("https://example.test/a"), true);
  assert.equal(isRasterDataUrl("data:image/png;base64,aGVsbG8="), true);
  assert.equal(isRasterDataUrl("data:image/svg+xml;base64,aGVsbG8="), false);
  mockResponse({ id: "a", source: "external", url: "javascript:alert(1)" });
  await assert.rejects(fetchFFFile("p1", 7, "a"), FFApiError);
  mockResponse({
    id: "a",
    source: "inline",
    url: "data:image/png;base64,aGVsbG8=",
  });
  assert.equal((await fetchFFFile("p1", 7, "a")).source, "inline");
});
