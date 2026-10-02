const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { createDevApiProxy } = require("../dev-api-proxy.cjs");

test("development API proxy preserves callback, cookies, method and no-store without HTML fallback", async () => {
  const backend = http
    .createServer((req, res) => {
      assert.equal(req.url, "/api/auth/archidoc/callback?code=test&state=test");
      assert.equal(req.headers.cookie, "session=test");
      res.writeHead(400, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Set-Cookie": "session=; Max-Age=0; Secure; HttpOnly",
      });
      res.end('{"error":"invalid_request"}');
    })
    .listen(0, "127.0.0.1");
  await once(backend, "listening");
  const proxy = createDevApiProxy(backend.address().port);
  const frontend = http
    .createServer((req, res) => proxy(req, res, () => res.end("metro")))
    .listen(0, "127.0.0.1");
  await once(frontend, "listening");
  try {
    const base = `http://127.0.0.1:${frontend.address().port}`;
    const response = await fetch(
      `${base}/api/auth/archidoc/callback?code=test&state=test`,
      { headers: { Cookie: "session=test" } },
    );
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("set-cookie"), /HttpOnly/);
    assert.deepEqual(await response.json(), { error: "invalid_request" });
    assert.equal(await (await fetch(`${base}/`)).text(), "metro");
    assert.equal(await (await fetch(`${base}/api-other`)).text(), "metro");
  } finally {
    frontend.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((r) => frontend.close(r)),
      new Promise((r) => backend.close(r)),
    ]);
  }
});
