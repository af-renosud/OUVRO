import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createPvItemsRouter } from "../pv-items";

const item = {
  id: 7,
  type: "reserve",
  title: "Joint silicone",
  description: null,
  location: "Cuisine",
  lot_code: "PLB",
  contractor_id: "c1",
  contractor_name: "Plomberie Martin",
  severity: "minor",
  status: "notified",
  status_group: "open",
  in_formal_pv: true,
  due_date: "2026-12-20",
  legal_deadline: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  origin: "ouvro",
  local_id: "snag_1",
  media: [
    {
      index: 0,
      file_name: "a.jpg",
      mime_type: "image/jpeg",
      media_type: "photo",
    },
  ],
};

test("pv-items proxy enforces contract, keeps the key server-side and maps failures", async () => {
  const previousUrl = process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
  const previousKey = process.env.OUVRO_API_KEY;
  process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = "https://archidoc.example";
  process.env.OUVRO_API_KEY = "fixture-only";
  let response = () =>
    Response.json({ version: 1, project_id: "p", total: 1, items: [item] });
  const seen: string[] = [];
  const logged: unknown[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...a: unknown[]) => logged.push(a);
  console.error = (...a: unknown[]) => logged.push(a);
  const app = express();
  app.use(
    "/api",
    createPvItemsRouter((async (url, init) => {
      seen.push(String(url));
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
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/pv-items/p`;
  try {
    let res = await fetch(base + "?type=reserve&scope=all");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal((await res.json()).items[0].id, 7);
    assert.equal(
      seen.at(-1),
      "https://archidoc.example/api/ouvro/projects/p/pv-items?type=reserve&scope=all",
    );
    await fetch(base);
    assert.equal(
      seen.at(-1),
      "https://archidoc.example/api/ouvro/projects/p/pv-items",
    );

    // Invalid query values never reach ARCHIDOC.
    const before = seen.length;
    assert.equal((await fetch(base + "?type=other")).status, 400);
    assert.equal((await fetch(base + "?scope=lifted")).status, 400);
    assert.equal(seen.length, before);

    // Shape violations become 502.
    for (const bad of [
      { version: 2, project_id: "p", total: 0, items: [] },
      { version: 1, project_id: "other", total: 0, items: [] },
      { version: 1, project_id: "p", total: 2, items: [item] },
      {
        version: 1,
        project_id: "p",
        total: 1,
        items: [{ ...item, status_group: "x" }],
      },
      {
        version: 1,
        project_id: "p",
        total: 1,
        items: [{ ...item, severity: "huge" }],
      },
      {
        version: 1,
        project_id: "p",
        total: 1,
        items: [{ ...item, media: [{ index: 0, media_type: "pdf" }] }],
      },
    ]) {
      response = () => Response.json(bad);
      assert.equal((await fetch(base)).status, 502);
    }

    // Undeployed route (HTML) vs unknown project (JSON).
    response = () =>
      new Response("<pre>Cannot GET /api/ouvro/projects/p/pv-items</pre>", {
        status: 404,
        headers: { "content-type": "text/html" },
      });
    res = await fetch(base);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, "PV_ITEMS_NOT_DEPLOYED");
    response = () =>
      Response.json({ error: "PROJECT_NOT_FOUND" }, { status: 404 });
    res = await fetch(base);
    assert.equal((await res.json()).error, "PV_ITEMS_NOT_FOUND");
    response = () => Response.json({ error: "secret detail" }, { status: 401 });
    res = await fetch(base);
    assert.equal(res.status, 401);
    response = () => Response.json({ error: "off" }, { status: 503 });
    res = await fetch(base);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "PV_ITEMS_UNAVAILABLE");
    response = () => Response.json({}, { status: 500 });
    assert.equal((await fetch(base)).status, 503);

    // Media link.
    const signed = "https://storage.example/a.jpg?signature=temporary";
    response = () => Response.json({ url: signed, expires_in_seconds: 300 });
    res = await fetch(base + "/7/media/0");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      url: signed,
      expires_in_seconds: 300,
    });
    assert.equal(
      seen.at(-1),
      "https://archidoc.example/api/ouvro/projects/p/pv-items/7/media/0",
    );
    response = () => Response.json({ url: "javascript:alert(1)" });
    assert.equal((await fetch(base + "/7/media/0")).status, 502);
    assert.equal((await fetch(base + "/abc/media/0")).status, 400);
    assert.equal((await fetch(base + "/7/media/-1")).status, 400);

    // Missing key fails closed without contacting ARCHIDOC.
    delete process.env.OUVRO_API_KEY;
    const count = seen.length;
    assert.equal((await fetch(base)).status, 503);
    assert.equal(seen.length, count);

    assert.ok(!JSON.stringify(logged).includes("signature=temporary"));
    assert.ok(!JSON.stringify(logged).includes("fixture-only"));
  } finally {
    console.log = originalLog;
    console.error = originalError;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previousUrl === undefined)
      delete process.env.EXPO_PUBLIC_ARCHIDOC_API_URL;
    else process.env.EXPO_PUBLIC_ARCHIDOC_API_URL = previousUrl;
    if (previousKey === undefined) delete process.env.OUVRO_API_KEY;
    else process.env.OUVRO_API_KEY = previousKey;
  }
});
