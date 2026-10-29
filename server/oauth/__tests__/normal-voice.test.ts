import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { createNormalVoiceRouter } from "../normal-voice";
import { OAuthError } from "../protocol";

test("voice processing requires project authorization and never opens other legacy routes", async () => {
  let allowed = false;
  let processed = 0;
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createNormalVoiceRouter({
      authorize: async (req) => {
        if (!allowed) throw new OAuthError(403, "WRITE_CONSENT_REQUIRED");
        assert.equal(req.body.projectId, "project-a");
        return {
          projectId: "project-a",
          subject: "user-a",
          forward: async () => {
            throw new Error("AI must not submit records");
          },
        };
      },
      transcribe: (_req, res) => {
        processed++;
        res.json({ transcription: "reserve" });
      },
      interpret: (_req, res) => {
        processed++;
        res.json({ intent: { action: "reserve" } });
      },
    }),
  );
  app.use((_req, res) => {
    res.status(403).json({ error: "OUVRO_WORKFLOW_NOT_ENABLED" });
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    for (const path of ["/api/transcribe", "/api/voice/interpret"]) {
      const request = () =>
        fetch(base + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: "project-a" }),
        });
      allowed = false;
      const denied = await request();
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("cache-control"), "no-store");
      assert.deepEqual(await denied.json(), {
        error: "WRITE_CONSENT_REQUIRED",
      });
      allowed = true;
      assert.equal((await request()).status, 200);
    }
    assert.equal(processed, 2);
    assert.equal((await fetch(base + "/api/transcribe")).status, 403);
    assert.equal(
      (await fetch(base + "/api/notes", { method: "POST" })).status,
      403,
    );
    assert.equal(processed, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
