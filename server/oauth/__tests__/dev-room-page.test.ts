import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createDevRoomPageRouter, devRoomPageEnabled, oauthReturnPath } from "../dev-room-page";
import { OUVRO_DEV_INTEGRATION_PROJECT, OUVRO_DEV_ROOMS_PATH } from "../../../shared/archidoc-oauth-profile";

const dev = {
  NODE_ENV: "development",
  EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED: "true",
  ARCHIDOC_OAUTH_DEV_ENABLED: "true",
};

test("auth-only synthetic entry and callback are excluded in production and with either development gate off", async () => {
  for (const env of [
    { ...dev, NODE_ENV: "production" },
    { ...dev, EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED: "false" },
    { ...dev, ARCHIDOC_OAUTH_DEV_ENABLED: "false" },
    {},
  ]) {
    assert.equal(devRoomPageEnabled(env), false);
    assert.equal(oauthReturnPath("development", OUVRO_DEV_INTEGRATION_PROJECT, env), "/");
    const app = express();
    app.use(createDevRoomPageRouter(env));
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      assert.equal((await fetch(`http://127.0.0.1:${port}${OUVRO_DEV_ROOMS_PATH}`)).status, 404);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  }
  assert.equal(oauthReturnPath("production", OUVRO_DEV_INTEGRATION_PROJECT, dev), "/");
  assert.equal(oauthReturnPath("development", "real-project", dev), "/");
});

test("approved development-only entry uses auth and room read endpoints, not capture writes", async () => {
  assert.equal(oauthReturnPath("development", OUVRO_DEV_INTEGRATION_PROJECT, dev), OUVRO_DEV_ROOMS_PATH);
  const app = express();
  app.use(createDevRoomPageRouter(dev));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const response = await fetch(`http://127.0.0.1:${port}${OUVRO_DEV_ROOMS_PATH}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-security-policy") || "", /connect-src 'self'/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const html = await response.text();
    for (const endpoint of ["/api/auth/archidoc/status", "/api/auth/archidoc/start", "/api/auth/archidoc/logout", "/api/project-rooms"]) {
      assert.ok(html.includes(endpoint), endpoint);
    }
    assert.ok(html.includes("X-CSRF-Token"));
    assert.ok(html.includes(OUVRO_DEV_INTEGRATION_PROJECT));
    assert.doesNotMatch(html, /\/api\/(ouvro\/snags|archidoc\/create-observation|uploads\/request-url)/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});