import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  createDevRoomPageRouter,
  devRoomPageEnabled,
  oauthReturnPath,
} from "../dev-room-page";
import {
  OUVRO_DEV_INTEGRATION_PROJECT,
  OUVRO_DEV_ROOMS_PATH,
} from "../../../shared/archidoc-oauth-profile";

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
    assert.equal(
      oauthReturnPath("development", OUVRO_DEV_INTEGRATION_PROJECT, env),
      "/",
    );
    const app = express();
    app.use(createDevRoomPageRouter(env));
    const server = createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const port = (server.address() as { port: number }).port;
      assert.equal(
        (await fetch(`http://127.0.0.1:${port}${OUVRO_DEV_ROOMS_PATH}`)).status,
        404,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  assert.equal(
    oauthReturnPath("production", OUVRO_DEV_INTEGRATION_PROJECT, dev),
    "/",
  );
  assert.equal(oauthReturnPath("development", "real-project", dev), "/");
});

test("approved development-only entry uses auth and room read endpoints, not capture writes", async () => {
  assert.equal(
    oauthReturnPath("development", OUVRO_DEV_INTEGRATION_PROJECT, dev),
    OUVRO_DEV_ROOMS_PATH,
  );
  const app = express();
  app.use(createDevRoomPageRouter(dev));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const response = await fetch(
      `http://127.0.0.1:${port}${OUVRO_DEV_ROOMS_PATH}`,
    );
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-security-policy") || "",
      /connect-src 'self'/,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    const html = await response.text();
    for (const endpoint of [
      "/api/auth/archidoc/status",
      "/api/auth/archidoc/start",
      "/api/auth/archidoc/logout",
      "/api/project-rooms",
    ]) {
      assert.ok(html.includes(endpoint), endpoint);
    }
    assert.ok(html.includes("X-CSRF-Token"));
    assert.ok(html.includes(OUVRO_DEV_INTEGRATION_PROJECT));
    assert.doesNotMatch(
      html,
      /\/api\/(ouvro\/snags|archidoc\/create-observation|uploads\/request-url)/,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("development failure return instructs a manual new connection and never starts one automatically", () => {
  const html = readFileSync("server/templates/archidoc-dev-rooms.html", "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  const nodes = new Map(
    ["connect", "refresh", "logout", "message", "rooms"].map((id) => [
      id,
      { textContent: "", disabled: false },
    ]),
  );
  const cleaned: string[] = [];
  let calls = 0;
  runInNewContext(script, {
    document: { getElementById: (id: string) => nodes.get(id) },
    location: {
      href: "https://ouvro.example/dev/archidoc-rooms?archidocAuth=failed&code=SENTINEL-code&state=SENTINEL-state",
      pathname: "/dev/archidoc-rooms",
    },
    history: {
      replaceState: (_state: unknown, _title: string, path: string) => {
        cleaned.push(path);
      },
    },
    fetch: () => {
      calls++;
      throw new Error("No requests on a failed development return");
    },
    URL,
  });
  assert.equal(calls, 0);
  assert.match(
    nodes.get("message")!.textContent,
    /sign-in could not be completed.*new connection attempt manually/,
  );
  assert.doesNotMatch(nodes.get("message")!.textContent, /SENTINEL/);
  assert.deepEqual(cleaned, ["/dev/archidoc-rooms"]);
});
