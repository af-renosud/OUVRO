import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createFfRouter } from "../ff";

test("F&F read proxy enforces contract, protects credentials and preserves failures", async () => {
  const previousUrl = process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
  const previousKey = process.env.OUVRO_API_KEY;
  process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = "https://archidoc.example";
  process.env.OUVRO_API_KEY = "fixture-only";
  let response = () =>
    Response.json({
      version: 1,
      projectId: "p",
      items: [],
      total: 0,
      pagination: null,
    });
  const seen: string[] = [];
  const app = express();
  app.use(
    "/api",
    createFfRouter((async (url, init) => {
      seen.push(String(url));
      assert.ok(
        String(url).startsWith(
          "https://archidoc.example/api/ouvro/projects/p/ff",
        ),
      );
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer fixture-only",
      );
      assert.equal(init?.redirect, "error");
      return response();
    }) as typeof fetch),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/ff/p`;
  try {
    let res = await fetch(base);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual((await res.json()).items, []);
    response = () => new Response("<html>Not deployed</html>", { status: 404 });
    res = await fetch(base);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, "FF_INTEGRATION_UNAVAILABLE");
    response = () => Response.json({ items: [] });
    assert.equal((await fetch(base)).status, 502);
    for (const status of [401, 422, 503]) {
      response = () =>
        Response.json({ error: "private upstream detail" }, { status });
      res = await fetch(base);
      assert.equal(res.status, status);
      assert.equal((await res.json()).error, "FF_REQUEST_FAILED");
    }
    response = () =>
      Response.json({
        id: "f",
        name: "Photo.png",
        source: "managed",
        url: "https://storage.example/photo?signature=temporary",
        expiresInSeconds: 300,
      });
    res = await fetch(base + "/items/1/files/f");
    assert.equal(res.status, 200);
    assert.equal((await res.json()).expiresInSeconds, 300);
    assert.equal(
      seen.at(-1),
      "https://archidoc.example/api/ouvro/projects/p/ff/1/files/f",
    );
    response = () =>
      Response.json({
        id: "f",
        name: "Bad",
        source: "external",
        url: "javascript:alert(1)",
      });
    assert.equal((await fetch(base + "/items/1/files/f")).status, 502);
    response = () =>
      Response.json({
        id: "f",
        name: "Bad",
        source: "inline",
        url: "data:image/svg+xml,<svg/>",
      });
    assert.equal((await fetch(base + "/items/1/files/f")).status, 502);
    assert.equal(
      (await fetch(base + "/items/not-a-number/files/f")).status,
      400,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previousUrl === undefined)
      delete process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
    else process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = previousUrl;
    if (previousKey === undefined) delete process.env.OUVRO_API_KEY;
    else process.env.OUVRO_API_KEY = previousKey;
  }
});
