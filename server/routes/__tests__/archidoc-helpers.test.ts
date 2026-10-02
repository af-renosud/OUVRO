/**
 * Guards the ARCHIDOC authentication contract of archidocJsonPost.
 *
 * ARCHIDOC enforces Bearer authentication on all intake endpoints
 * (security hardening on their side, ~2026-07-16). Every archidocJsonPost
 * call targets the ARCHIDOC API, so the Authorization header is attached
 * centrally in the helper. These tests ensure:
 *   1. The Bearer key is sent when OUVRO_API_KEY is set.
 *   2. In production, a missing key refuses to forward (no silent
 *      unauthenticated requests).
 *   3. In development, a missing key still forwards without the header.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { archidocJsonPost } from "../archidoc-helpers";

describe("archidocJsonPost — Authorization: Bearer header authentication", () => {
  let server: http.Server;
  let port: number;
  let capturedHeaders: http.IncomingHttpHeaders = {};
  let capturedBody = "";
  let requestCount = 0;

  const originalKey = process.env.OUVRO_API_KEY;
  const originalNodeEnv = process.env.NODE_ENV;

  before(async () => {
    server = http.createServer((req, res) => {
      requestCount += 1;
      capturedHeaders = req.headers;
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        capturedBody = raw;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected server to bind to a numeric port");
    }
    port = address.port;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    if (originalKey === undefined) delete process.env.OUVRO_API_KEY;
    else process.env.OUVRO_API_KEY = originalKey;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  beforeEach(() => {
    capturedHeaders = {};
    capturedBody = "";
    requestCount = 0;
    delete process.env.OUVRO_API_KEY;
    delete process.env.NODE_ENV;
  });

  it("sends Authorization: Bearer header when OUVRO_API_KEY is set", async () => {
    process.env.OUVRO_API_KEY = "test-secret-key-helpers";
    const result = await archidocJsonPost(
      `http://localhost:${port}/api/field-observations`,
      { summary: "Test" },
      "Create observation in ARCHIDOC",
    );
    assert.ok(!("error" in result), "Expected success result");
    assert.equal(
      capturedHeaders["authorization"],
      "Bearer test-secret-key-helpers",
      "Authorization header must be 'Bearer {OUVRO_API_KEY}'",
    );
    assert.equal(capturedHeaders["content-type"], "application/json");
    const sent = JSON.parse(capturedBody) as Record<string, unknown>;
    assert.equal(sent.summary, "Test");
  });

  it("refuses to forward in production when OUVRO_API_KEY is missing", async () => {
    process.env.NODE_ENV = "production";
    const result = await archidocJsonPost(
      `http://localhost:${port}/api/field-observations`,
      { summary: "Test" },
      "Create observation in ARCHIDOC",
    );
    assert.ok("error" in result, "Expected error result");
    if ("error" in result) {
      assert.equal(result.status, 500);
      assert.match(result.error, /misconfigured/i);
    }
    assert.equal(
      requestCount,
      0,
      "No request may leave the server without credentials in production",
    );
  });

  it("omits Authorization header in development when OUVRO_API_KEY is unset", async () => {
    const result = await archidocJsonPost(
      `http://localhost:${port}/api/field-observations`,
      { summary: "Test" },
      "Create observation in ARCHIDOC",
    );
    assert.ok(
      !("error" in result),
      "Expected success result in development mode",
    );
    assert.equal(
      capturedHeaders["authorization"],
      undefined,
      "Authorization header must be absent when OUVRO_API_KEY is unset in development",
    );
  });
});
