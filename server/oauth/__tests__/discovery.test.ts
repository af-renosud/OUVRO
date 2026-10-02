import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Protocol, type Config, type Transport } from "../protocol";
import type { DiscoveryDiagnostic } from "../discovery";
import { discoveryPaths } from "../../../shared/archidoc-oauth-profile";

const origin = "https://archiouvro.com";
const pinned = `${origin}/.well-known/oauth-authorization-server`;
const secret = "TOKEN_PRIVATE_7391";
const config: Config = {
  secret,
  key: randomBytes(32),
  databaseUrl: "unused",
  integrationKey: secret + "integration",
};
const metadata = () => ({
  issuer: origin,
  ...Object.fromEntries(
    Object.entries(discoveryPaths).map(([key, path]) => [key, origin + path]),
  ),
});

async function check(
  transport: Transport,
  stage: DiscoveryDiagnostic["stage"],
  expected: Partial<DiscoveryDiagnostic>,
) {
  const events: DiscoveryDiagnostic[] = [];
  let calls = 0;
  const protocol = new Protocol(
    config,
    (url, init) => {
      calls++;
      assert.equal(url, pinned);
      assert.equal(init.redirect, "manual");
      assert.equal(init.method, "GET");
      assert.ok(init.signal);
      return transport(url, init);
    },
    (event) => events.push(event),
  );
  for (let i = 0; i < 2; i++)
    await assert.rejects(protocol.ensureDiscovery(), {
      status: 503,
      code: "OAUTH_DISCOVERY_INVALID",
    });
  assert.equal(calls, 1, "failed discovery stays cached; no retry");
  assert.equal(events.length, 1);
  assert.equal(events[0].stage, stage);
  assert.deepEqual(
    { ...events[0], elapsedMs: 0 },
    { stage, ...expected, elapsedMs: 0 },
  );
  assert.ok(events[0].elapsedMs >= 0 && events[0].elapsedMs <= 120000);
  assert.ok(!JSON.stringify(events).includes(secret));
}

test("discovery HTTP error records bounded status/type but not body or headers", async () => {
  await check(
    async () =>
      new Response(JSON.stringify({ error: secret }), {
        status: 502,
        headers: {
          "content-type": `APPLICATION/JSON; token=${secret}`,
          "set-cookie": secret,
        },
      }),
    "http",
    { status: 502, contentType: "application/json", finalUrl: pinned },
  );
  await check(
    async () =>
      new Response(secret, {
        status: 401,
        headers: { "content-type": `x-${secret}` },
      }),
    "http",
    { status: 401, contentType: "[other]", finalUrl: pinned },
  );
  await check(
    async () => {
      const res = new Response(secret, { status: 500 });
      Object.defineProperty(res, "url", {
        value: `${pinned}?token=${secret}#${secret}`,
      });
      return res;
    },
    "http",
    { status: 500, contentType: "text/plain", finalUrl: pinned },
  );
});

test("discovery rejects redirect without following, redacts hostile location and final URL", async () => {
  await check(
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: `https://evil.example/${secret}?auth=${secret}` },
      }),
    "redirect",
    { status: 302, finalUrl: pinned, redirectTarget: "[redacted]" },
  );
  await check(
    async () => {
      const res = new Response("ok");
      Object.defineProperty(res, "url", {
        value: `https://evil.example/${secret}?auth=${secret}`,
      });
      Object.defineProperty(res, "redirected", { value: true });
      return res;
    },
    "redirect",
    {
      status: 200,
      contentType: "text/plain",
      finalUrl: "[redacted]",
      redirectTarget: "[redacted]",
    },
  );
  await check(
    async () =>
      new Response(null, {
        status: 307,
        headers: { location: `${pinned}?code=${secret}` },
      }),
    "redirect",
    { status: 307, finalUrl: pinned, redirectTarget: pinned },
  );
});

test("discovery network errors only allowlist codes/names, including causes", async () => {
  await check(
    async () => {
      throw Object.assign(new Error(secret), {
        code: "ECONNRESET",
        cause: new Error(secret),
      });
    },
    "network",
    { errorCode: "ECONNRESET" },
  );
  await check(
    async () => {
      throw Object.assign(new Error(secret), { code: secret, name: secret });
    },
    "network",
    { errorCode: "unknown" },
  );
  await check(
    async () => {
      throw new Error(secret, {
        cause: Object.assign(new Error(secret), { code: "ENOTFOUND" }),
      });
    },
    "network",
    { errorCode: "ENOTFOUND" },
  );
});

test("discovery timeout remains 12 seconds and is classified without exposing error details", async () => {
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await check(
      async (_url, init) => {
        await new Promise<void>((_resolve, reject) => {
          const signal = init.signal!;
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
        throw new Error(secret);
      },
      "network",
      { errorCode: "TimeoutError" },
    );
  } finally {
    clearInterval(keepAlive);
  }
});

test("discovery distinguishes malformed JSON, contract mismatch and bounded body", async () => {
  await check(
    async () =>
      new Response(`{"secret":"${secret}"`, {
        headers: { "content-type": "application/json" },
      }),
    "json",
    { status: 200, contentType: "application/json", finalUrl: pinned },
  );
  await check(
    async () => new Response(JSON.stringify({ ...metadata(), issuer: secret })),
    "contract",
    { status: 200, contentType: "text/plain", finalUrl: pinned },
  );
  await check(
    async () => new Response(null, { headers: { "content-length": "65537" } }),
    "body",
    { status: 200, finalUrl: pinned },
  );
  await check(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(secret + "x".repeat(65536)),
            );
            controller.close();
          },
        }),
      ),
    "body",
    { status: 200, finalUrl: pinned },
  );
  await check(
    async () =>
      new Response(
        new ReadableStream({
          pull() {
            throw Object.assign(new Error(secret), { code: "ECONNRESET" });
          },
        }),
      ),
    "body",
    { status: 200, errorCode: "ECONNRESET", finalUrl: pinned },
  );
});

test("successful pinned metadata produces no failure log", async () => {
  const events: DiscoveryDiagnostic[] = [];
  const protocol = new Protocol(
    config,
    async (url, init) => {
      assert.equal(url, pinned);
      assert.equal(init.redirect, "manual");
      return new Response(JSON.stringify(metadata()), {
        headers: { "content-type": "application/json" },
      });
    },
    (event) => events.push(event),
  );
  await protocol.ensureDiscovery();
  await protocol.ensureDiscovery();
  assert.deepEqual(events, []);
});
