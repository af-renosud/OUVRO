import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { createOAuthRouter } from "../../oauth/router.ts";

let upstream: http.Server;
let upstreamPort = 0;
let receivedPath = "";
let receivedAuthorization: string | undefined;
let receivedCookie: string | undefined;

async function startApp(): Promise<{ server: http.Server; port: number }> {
  const app = express();
  // Exercise the no-configuration boundary without inheriting real workspace
  // credentials or pilot settings. No upstream transport is enabled.
  app.use("/api", createOAuthRouter({ config: () => undefined }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return { server, port: (server.address() as { port: number }).port };
}

describe("GET /api/project-rooms", () => {
  before(async () => {
    upstream = http.createServer((req, res) => {
      receivedPath = req.url || "";
      receivedAuthorization = req.headers.authorization;
      receivedCookie = req.headers.cookie;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          projectId: "project-a",
          rooms: [
            {
              reference: "A-01",
              name: "Entrée",
              floor: "RDC",
              roomNumber: "01",
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) => upstream.listen(0, resolve));
    upstreamPort = (upstream.address() as { port: number }).port;
  });

  after(async () => {
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  beforeEach(() => {
    process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = `http://localhost:${upstreamPort}`;
    process.env.OUVRO_API_KEY = "test-room-key";
    delete process.env.ARCHIDOC_ROOMS_PATH_TEMPLATE;
    receivedPath = "";
    receivedAuthorization = undefined;
    receivedCookie = undefined;
  });

  it("fails closed without a configured path", async () => {
    const { server, port } = await startApp();
    try {
      const response = await fetch(
        `http://localhost:${port}/api/project-rooms?projectId=project-a`,
      );
      const body = (await response.json()) as { error?: string };
      assert.equal(response.status, 503);
      assert.equal(body.error, "ROOM_AUTH_UNAVAILABLE");
      assert.equal(receivedPath, "");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("fails closed even with configured path, Bearer and arbitrary client cookie", async () => {
    process.env.ARCHIDOC_ROOMS_PATH_TEMPLATE =
      "/confirmed/projects/{projectId}/rooms";
    const { server, port } = await startApp();
    try {
      const response = await fetch(
        `http://localhost:${port}/api/project-rooms?projectId=project%20a`,
        {
          headers: { Cookie: "connect.sid=untrusted" },
        },
      );
      const body = (await response.json()) as { error?: string };
      assert.equal(response.status, 503);
      assert.equal(body.error, "ROOM_AUTH_UNAVAILABLE");
      assert.equal(receivedPath, "");
      assert.equal(receivedAuthorization, undefined);
      assert.equal(receivedCookie, undefined);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
