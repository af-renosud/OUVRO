import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { projectRoomsRouter } from "../project-rooms.ts";

let upstream: http.Server;
let upstreamPort = 0;
let receivedPath = "";
let receivedAuthorization: string | undefined;

async function startApp(): Promise<{ server: http.Server; port: number }> {
  const app = express();
  app.use("/api", projectRoomsRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return { server, port: (server.address() as { port: number }).port };
}

describe("GET /api/project-rooms", () => {
  before(async () => {
    upstream = http.createServer((req, res) => {
      receivedPath = req.url || "";
      receivedAuthorization = req.headers.authorization;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          rooms: [{ id: "canonical-1", reference: "A-01", name: "Entrée" }],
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
  });

  it("fails explicitly while the upstream contract is unconfirmed", async () => {
    const { server, port } = await startApp();
    try {
      const response = await fetch(
        `http://localhost:${port}/api/project-rooms?projectId=project-a`,
      );
      const body = (await response.json()) as { code?: string };
      assert.equal(response.status, 501);
      assert.equal(body.code, "ROOM_CONTRACT_UNCONFIRMED");
      assert.equal(receivedPath, "");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("uses the configured project path and Bearer auth without changing room ids", async () => {
    process.env.ARCHIDOC_ROOMS_PATH_TEMPLATE =
      "/confirmed/projects/{projectId}/rooms";
    const { server, port } = await startApp();
    try {
      const response = await fetch(
        `http://localhost:${port}/api/project-rooms?projectId=project%20a`,
      );
      const body = (await response.json()) as {
        rooms: { id: string; reference: string; name: string }[];
      };
      assert.equal(response.status, 200);
      assert.equal(receivedPath, "/confirmed/projects/project%20a/rooms");
      assert.equal(receivedAuthorization, "Bearer test-room-key");
      assert.deepEqual(body.rooms, [
        { id: "canonical-1", reference: "A-01", name: "Entrée" },
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});