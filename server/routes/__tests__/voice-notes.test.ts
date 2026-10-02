/**
 * Tests for the voice agent server pieces:
 *  - parseVoiceIntent (pure validation of the model's JSON output)
 *  - looksLikeRouteNotDeployed (HTML 404 vs JSON 404 discrimination)
 *  - POST /api/notes/sync proxy: validation, Bearer auth injection,
 *    ENDPOINT_NOT_LIVE mapping, success passthrough.
 *
 * Run: npx tsx --test server/routes/__tests__/voice-notes.test.ts
 */

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { parseVoiceIntent } from "../../../shared/voice-intent-types.ts";
import { notesRouter, looksLikeRouteNotDeployed } from "../notes.ts";

describe("parseVoiceIntent", () => {
  it("accepts a minimal valid task intent", () => {
    const intent = parseVoiceIntent({
      action: "task",
      title: "Appeler l'électricien",
    });
    assert.deepEqual(intent, {
      action: "task",
      title: "Appeler l'électricien",
    });
  });

  it("keeps fault fields (severity, contractor, location)", () => {
    const intent = parseVoiceIntent({
      action: "fault",
      title: "Prise arrachée",
      severity: "major",
      contractorName: "Lot élec",
      location: "RDC",
    });
    assert.equal(intent?.severity, "major");
    assert.equal(intent?.contractorName, "Lot élec");
    assert.equal(intent?.location, "RDC");
  });

  it("drops severity on task and priority on fault", () => {
    const task = parseVoiceIntent({
      action: "task",
      title: "x",
      severity: "major",
      priority: "high",
    });
    assert.equal(task?.severity, undefined);
    assert.equal(task?.priority, "high");
    const fault = parseVoiceIntent({
      action: "fault",
      title: "x",
      priority: "high",
      severity: "minor",
    });
    assert.equal(fault?.priority, undefined);
    assert.equal(fault?.severity, "minor");
  });

  it("rejects unknown actions, missing title, and non-objects", () => {
    assert.equal(parseVoiceIntent({ action: "none" }), null);
    assert.equal(parseVoiceIntent({ action: "task", title: "  " }), null);
    assert.equal(parseVoiceIntent("task"), null);
    assert.equal(parseVoiceIntent(null), null);
    assert.equal(
      parseVoiceIntent({ action: "delete_everything", title: "x" }),
      null,
    );
  });

  it("ignores invalid severity/priority values", () => {
    const intent = parseVoiceIntent({
      action: "reserve",
      title: "x",
      severity: "catastrophic",
    });
    assert.equal(intent?.severity, undefined);
  });
});

describe("looksLikeRouteNotDeployed", () => {
  it("matches HTML 'Cannot POST' 404s", () => {
    assert.equal(
      looksLikeRouteNotDeployed(404, "Cannot POST /api/ouvro/project-notes"),
      true,
    );
    assert.equal(
      looksLikeRouteNotDeployed(404, "<!DOCTYPE html><html>Not Found</html>"),
      true,
    );
  });
  it("does not match JSON 404s or other statuses", () => {
    assert.equal(
      looksLikeRouteNotDeployed(404, '{"error":"project not found"}'),
      false,
    );
    assert.equal(looksLikeRouteNotDeployed(500, "Cannot POST /x"), false);
  });
});

describe("POST /api/notes/sync", () => {
  let upstream: http.Server;
  let upstreamPort: number;
  let app: http.Server;
  let appPort: number;
  let upstreamHandler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: string,
  ) => void;
  let lastAuthHeader: string | undefined;
  const originalEnv = { ...process.env };

  before(async () => {
    upstream = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        lastAuthHeader = req.headers["authorization"];
        upstreamHandler(req, res, body);
      });
    });
    await new Promise<void>((resolve) => upstream.listen(0, resolve));
    upstreamPort = (upstream.address() as { port: number }).port;

    process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = `http://localhost:${upstreamPort}`;
    process.env.OUVRO_API_KEY = "test-key-123";

    const exp = express();
    exp.use(express.json());
    exp.use("/api", notesRouter);
    app = http.createServer(exp);
    await new Promise<void>((resolve) => app.listen(0, resolve));
    appPort = (app.address() as { port: number }).port;
  });

  after(async () => {
    process.env.EXPO_PUBLIC_ARCHIDOC_API_URL =
      originalEnv.EXPO_PUBLIC_ARCHIDOC_API_URL;
    process.env.OUVRO_API_KEY = originalEnv.OUVRO_API_KEY;
    await new Promise<void>((r) => upstream.close(() => r()));
    await new Promise<void>((r) => app.close(() => r()));
  });

  beforeEach(() => {
    lastAuthHeader = undefined;
  });

  async function post(body: unknown) {
    const res = await fetch(`http://localhost:${appPort}/api/notes/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      data: (await res.json()) as Record<string, unknown>,
    };
  }

  const VALID = {
    localId: "note_1",
    projectId: "proj_1",
    projectName: "Chantier A",
    content: "La note",
    createdAt: "2026-08-11T10:00:00.000Z",
  };

  it("rejects missing projectId and missing content with 400", async () => {
    const noProject = await post({ ...VALID, projectId: "" });
    assert.equal(noProject.status, 400);
    const noContent = await post({ ...VALID, content: "   " });
    assert.equal(noContent.status, 400);
  });

  it("forwards with Bearer auth and returns archidocNoteId on success", async () => {
    upstreamHandler = (_req, res, body) => {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      assert.equal(parsed.projectId, "proj_1");
      assert.equal(parsed.content, "La note");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "note_abc" }));
    };
    const result = await post(VALID);
    assert.equal(result.status, 200);
    assert.equal(result.data.success, true);
    assert.equal(result.data.archidocNoteId, "note_abc");
    assert.equal(lastAuthHeader, "Bearer test-key-123");
  });

  it("maps HTML 404 (route not deployed) to 503 ENDPOINT_NOT_LIVE", async () => {
    upstreamHandler = (_req, res) => {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end(
        "<!DOCTYPE html><html><body><pre>Cannot POST /api/ouvro/project-notes</pre></body></html>",
      );
    };
    const result = await post(VALID);
    assert.equal(result.status, 503);
    assert.equal(result.data.code, "ENDPOINT_NOT_LIVE");
  });

  it("maps a JSON-bodied 404 to a plain 502 (route exists, payload rejected)", async () => {
    upstreamHandler = (_req, res) => {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "project not found" }));
    };
    const result = await post(VALID);
    assert.equal(result.status, 502);
    assert.equal(result.data.code, undefined);
  });
});
