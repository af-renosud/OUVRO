import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { pilotBoundaryEnabled, pilotLegacyBoundary } from "../pilot-boundary";
import { registerRoutes } from "../../routes";

test("only the exact production pilot switch closes the legacy boundary, even with incomplete policy", () => {
  assert.equal(
    pilotBoundaryEnabled({
      NODE_ENV: "production",
      ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
    }),
    true,
  );
  for (const env of [
    { NODE_ENV: "development", ARCHIDOC_OAUTH_PILOT_ENABLED: "true" },
    { NODE_ENV: "test", ARCHIDOC_OAUTH_PILOT_ENABLED: "true" },
    { NODE_ENV: "production", ARCHIDOC_OAUTH_PILOT_ENABLED: "TRUE" },
    { NODE_ENV: "production" },
  ])
    assert.equal(pilotBoundaryEnabled(env), false);
});

test("production route order allows health/OAuth but blocks every remaining API method before legacy handlers", async () => {
  const original = { ...process.env };
  let server: ReturnType<typeof createServer> | undefined;
  try {
    process.env.NODE_ENV = "production";
    process.env.ARCHIDOC_OAUTH_PILOT_ENABLED = "true";
    delete process.env.ARCHIDOC_OAUTH_PILOT_SUBJECT;
    delete process.env.ARCHIDOC_OAUTH_PILOT_PROJECT_ID;
    delete process.env.ARCHIDOC_OAUTH_ENABLED;
    const app = express();
    app.use(express.json());
    server = await registerRoutes(app);
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("x-ouvro-pilot-boundary"), "true");
    assert.equal(health.headers.get("cache-control"), "no-store");
    const oauth = await fetch(`${base}/api/auth/archidoc/status`);
    assert.equal(oauth.status, 200);
    assert.deepEqual(await oauth.json(), { enabled: false, connected: false });

    for (const [method, path] of [
      ["GET", "/api/contractors?token=private"],
      ["GET", "/api/project-files?projectId=private"],
      ["POST", "/api/snags"],
      ["PUT", "/api/notes/private"],
      ["PATCH", "/api/unknown"],
      ["DELETE", "/api/unknown"],
      ["GET", "/api/dev-captures"],
      ["GET", "/api/not-yet-registered"],
    ]) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          Authorization: "Bearer private",
          "X-Integration-Key": "private",
          "Content-Type": "application/json",
        },
        ...(["POST", "PUT", "PATCH"].includes(method)
          ? { body: '{"secret":"private"}' }
          : {}),
      });
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("pragma"), "no-cache");
      const body = await response.text();
      assert.equal(body, '{"error":"OUVRO_WORKFLOW_NOT_ENABLED"}');
      assert.equal(body.includes("private"), false);
    }
  } finally {
    if (server?.listening)
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    for (const key of new Set([
      ...Object.keys(process.env),
      ...Object.keys(original),
    ])) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});

test("disabled and nonproduction boundary preserves next router, including native-development requests", async () => {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    ARCHIDOC_OAUTH_PILOT_ENABLED: process.env.ARCHIDOC_OAUTH_PILOT_ENABLED,
  };
  const app = express();
  app.use("/api", pilotLegacyBoundary);
  app.use("/api", (_req, res) => res.json({ legacy: true }));
  const server = createServer(app);
  try {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/anything`;
    for (const [environment, flag] of [
      ["development", "true"],
      ["production", "TRUE"],
      ["production", "false"],
    ] as const) {
      process.env.NODE_ENV = environment;
      process.env.ARCHIDOC_OAUTH_PILOT_ENABLED = flag;
      const response = await fetch(base, {
        method: "POST",
        headers: { Authorization: "Bearer native" },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { legacy: true });
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previous.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.NODE_ENV;
    if (previous.ARCHIDOC_OAUTH_PILOT_ENABLED === undefined)
      delete process.env.ARCHIDOC_OAUTH_PILOT_ENABLED;
    else
      process.env.ARCHIDOC_OAUTH_PILOT_ENABLED =
        previous.ARCHIDOC_OAUTH_PILOT_ENABLED;
  }
});
