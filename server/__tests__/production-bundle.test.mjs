import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";

test(
  "production executable retires the pilot and fails closed for normal writes",
  { timeout: 20000 },
  async () => {
    const reservation = createServer();
    reservation.listen(0, "127.0.0.1");
    await once(reservation, "listening");
    const port = reservation.address().port;
    await new Promise((resolve) => reservation.close(resolve));
    // No inherited secrets, database connection, or live authorization.
    const child = spawn(process.execPath, ["server_dist/index.js"], {
      env: {
        NODE_ENV: "production",
        PORT: String(port),
        OUVRO_API_KEY: "fixture-only-not-a-real-key",
        EXPO_PUBLIC_ARCHIDOC_API_URL: "https://fixture.invalid",
        ARCHIDOC_NORMAL_WRITES_ENABLED: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.stderr.on("data", (data) => {
      output += data;
    });
    const base = `http://127.0.0.1:${port}`;
    try {
      const deadline = Date.now() + 10000;
      while (!output.includes("express server serving on port")) {
        assert.equal(child.exitCode, null, output);
        assert.ok(Date.now() < deadline, output);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(
        (await fetch(base + "/", { redirect: "manual" })).status,
        200,
      );
      for (const path of [
        "/photo-capture",
        "/capture-pilot",
        "/capture-pilot/assets/app.js",
        "/api/capture-pilot/status",
        "/api/capture-pilot/projects/p/uploads",
        "/api/capture-pilot/projects/p/snags",
        "/api/auth/archidoc/capture/start",
      ]) {
        const response = await fetch(base + path);
        assert.equal(response.status, 410, path);
        assert.match(await response.text(), /CAPTURE_PILOT_RETIRED/);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
      for (const path of ["/api/uploads/request-url", "/api/snags/submit"]) {
        const response = await fetch(base + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: "fixture-project",
            name: "fixture.jpg",
            contentType: "image/jpeg",
            size: 1,
            localId: "fixture-local",
            type: "defaut",
            title: "Fixture",
            capturedAt: "2026-10-07T12:00:00.000Z",
            media: [],
          }),
        });
        assert.equal(response.status, 503, path);
        assert.match(await response.text(), /AUTH_NOT_AVAILABLE/);
      }
    } finally {
      if (child.exitCode === null) {
        child.kill();
        await once(child, "exit");
      }
    }
  },
);
