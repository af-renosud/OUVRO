import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createCapturePageRouter } from "../capture-page";

test("enabled browser pilot does not intercept native manifest requests", async () => {
  const app = express();
  app.use(
    createCapturePageRouter({
      NODE_ENV: "production",
      ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
      ARCHIDOC_CAPTURE_PILOT_ENABLED: "true",
    }),
  );
  app.get(["/", "/manifest"], (req, res) => {
    res.json({ platform: req.header("expo-platform") });
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const platform of ["ios", "android"]) {
      for (const path of ["/", "/manifest"]) {
        const response = await fetch(base + path, {
          headers: { "expo-platform": platform },
          redirect: "manual",
        });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { platform });
      }
    }
    const browser = await fetch(base, { redirect: "manual" });
    assert.equal(browser.status, 302);
    assert.equal(browser.headers.get("location"), "/capture-pilot");
    assert.match(browser.headers.get("vary") || "", /expo-platform/i);
    assert.equal(browser.headers.get("cache-control"), "no-store");
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
