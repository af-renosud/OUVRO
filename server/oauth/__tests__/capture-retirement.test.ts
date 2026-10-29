import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import {
  createRetiredCapturePages,
  retiredCaptureApi,
  rejectRetiredCapture,
} from "../retired-capture";
import { createOAuthRouter } from "../router";
import { pilotBoundaryEnabled } from "../pilot-boundary";

test("retired pilot routes never consult authorization, issue uploads, or serve draft code", async () => {
  const app = express();
  let authCalls = 0;
  app.use(createRetiredCapturePages());
  app.use("/api", retiredCaptureApi);
  app.all("/api/auth/archidoc/capture/start", rejectRetiredCapture);
  app.use(express.json());
  app.use(
    "/api",
    createOAuthRouter({
      config: () => {
        authCalls++;
        return undefined;
      },
    }),
  );
  app.get("/", (_req, res) => res.send("normal app"));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    for (const path of [
      "/capture-pilot",
      "/photo-capture",
      "/capture-pilot/assets/app.js",
      "/api/capture-pilot/status",
      "/api/capture-pilot/projects/p/rooms",
      "/api/capture-pilot/projects/p/uploads",
      "/api/capture-pilot/projects/p/snags",
      "/api/auth/archidoc/capture/start",
    ]) {
      for (const method of ["GET", "POST"]) {
        const response = await fetch(base + path, {
          method,
          ...(method === "POST"
            ? {
                headers: { "Content-Type": "application/json" },
                body: "{stale invalid body",
              }
            : {}),
        });
        assert.equal(response.status, 410, `${method} ${path}`);
        assert.match(await response.text(), /CAPTURE_PILOT_RETIRED/);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
    }
    assert.equal(authCalls, 0);
    for (const platform of ["ios", "android", "web"]) {
      const response = await fetch(base + "/", {
        headers: { "expo-platform": platform },
      });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), "normal app");
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    );
  }
});

test("normal consent or writes keep unrelated workflows paused without capture-pilot flags", () => {
  for (const key of [
    "ARCHIDOC_NORMAL_WRITES_ENABLED",
    "ARCHIDOC_NORMAL_CONSENT_ENABLED",
  ]) {
    assert.equal(
      pilotBoundaryEnabled({ NODE_ENV: "production", [key]: "true" }),
      true,
    );
  }
});
