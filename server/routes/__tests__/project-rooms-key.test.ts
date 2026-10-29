import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import {
  createProjectRoomsKeyRouter,
  type RoomsUpstream,
} from "../project-rooms-key";

async function withApp(
  upstream: RoomsUpstream,
  run: (get: (q: string) => Promise<globalThis.Response>) => Promise<void>,
) {
  const saved = {
    url: process.env.EXPO_PUBLIC_ARCHIDOC_API_URL,
    key: process.env.OUVRO_API_KEY,
  };
  process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = "https://archidoc.example";
  process.env.OUVRO_API_KEY = "fixture-key";
  const app = express();
  app.use("/api", createProjectRoomsKeyRouter(upstream));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  try {
    await run((q) =>
      fetch(`http://127.0.0.1:${port}/api/project-rooms/key${q}`),
    );
  } finally {
    server.close();
    for (const [k, v] of [
      ["EXPO_PUBLIC_ARCHIDOC_API_URL", saved.url],
      ["OUVRO_API_KEY", saved.key],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

test("loads rooms with the integration key only", async () => {
  let seen: { url: string; auth?: string } | undefined;
  await withApp(
    async (url, headers) => {
      seen = { url, auth: headers.Authorization };
      return json(200, {
        projectId: "p1",
        rooms: [
          { reference: "r1", name: "Cuisine", floor: "RDC", roomNumber: "1" },
        ],
      });
    },
    async (get) => {
      const res = await get("?projectId=p1");
      assert.equal(res.status, 200);
      assert.deepEqual(
        (await res.json()).rooms.map((r: { name: string }) => r.name),
        ["Cuisine"],
      );
    },
  );
  assert.equal(
    seen?.url,
    "https://archidoc.example/api/ouvro/projects/p1/rooms",
  );
  assert.equal(seen?.auth, "Bearer fixture-key");
});

test("reports when ARCHIDOC still requires a user sign-in", async () => {
  await withApp(
    async () => json(401, { error: "SESSION_REQUIRED" }),
    async (get) => {
      const res = await get("?projectId=p1");
      assert.equal(res.status, 503);
      assert.equal((await res.json()).error, "ROOM_KEY_ACCESS_NOT_ENABLED");
    },
  );
});

test("rejects bad input and invalid upstream answers", async () => {
  await withApp(
    async () => json(200, { projectId: "other", rooms: [] }),
    async (get) => {
      assert.equal((await get("")).status, 400);
      assert.equal((await get("?projectId=../x")).status, 400);
      assert.equal((await get("?projectId=p1")).status, 502);
    },
  );
  await withApp(
    async () => json(404, {}),
    async (get) => {
      assert.equal((await get("?projectId=p1")).status, 404);
    },
  );
  await withApp(
    async () => {
      throw new Error("down");
    },
    async (get) => {
      assert.equal((await get("?projectId=p1")).status, 504);
    },
  );
});
