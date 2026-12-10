import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import {
  parsePvItemsEnvelope,
  groupByCompany,
  filterByScope,
  pendingLocalRows,
  freshnessLabel,
  UNASSIGNED_COMPANY,
} from "../../../shared/pv-items";

// The cache store touches AsyncStorage/FileSystem; replace it with memory.
const saved: unknown[][] = [];
mock.module("../durable-queue-store", {
  namedExports: {
    DurableQueueStore: class {
      async load() {
        return [];
      }
      async save(items: unknown[]) {
        saved.push(JSON.parse(JSON.stringify(items)));
      }
    },
  },
});

// Loaded after the module mock is registered (CJS output forbids top-level await).
const load = async () => ({
  ...(await import("../pv-items-api")),
  ...(await import("../offline-pv-items")),
});

const rawItem = (over: Record<string, unknown> = {}) => ({
  id: 1,
  type: "reserve",
  title: "Joint",
  description: "Silicone manquant",
  location: "Cuisine",
  lot_code: "PLB",
  contractor_id: 42,
  contractor_name: "Plomberie Martin",
  severity: "major",
  status: "notified",
  status_group: "open",
  in_formal_pv: true,
  due_date: "2026-12-20",
  legal_deadline: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: null,
  origin: "ouvro",
  local_id: "snag_a",
  media: [
    {
      index: 1,
      file_name: "b.mp4",
      mime_type: "video/mp4",
      media_type: "video",
      duration_seconds: 12,
    },
    {
      index: 0,
      file_name: "a.jpg",
      mime_type: "image/jpeg",
      media_type: "photo",
    },
  ],
  ...over,
});
const envelope = (items: unknown[]) => ({
  version: 1,
  project_id: "p1",
  total: items.length,
  items,
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
function respond(value: unknown, status = 200, type = "application/json") {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return new Response(
      typeof value === "string" ? value : JSON.stringify(value),
      { status, headers: { "content-type": type } },
    );
  }) as typeof fetch;
  return calls;
}

test("maps snake_case to camelCase, normalises ids and sorts media", () => {
  const env = parsePvItemsEnvelope(envelope([rawItem()]), "p1")!;
  const i = env.items[0];
  assert.equal(i.lotCode, "PLB");
  assert.equal(i.contractorId, "42");
  assert.equal(i.contractorName, "Plomberie Martin");
  assert.equal(i.statusGroup, "open");
  assert.equal(i.inFormalPv, true);
  assert.equal(i.localId, "snag_a");
  assert.equal(i.legalDeadline, null);
  assert.deepEqual(
    i.media.map((m) => [m.index, m.mediaType]),
    [
      [0, "photo"],
      [1, "video"],
    ],
  );
  assert.equal(env.generatedAt, null);
});

test("rejects envelopes for another project or with wrong totals", () => {
  assert.equal(parsePvItemsEnvelope(envelope([rawItem()]), "p2"), null);
  assert.equal(
    parsePvItemsEnvelope({ ...envelope([rawItem()]), total: 3 }, "p1"),
    null,
  );
  assert.equal(
    parsePvItemsEnvelope(envelope([rawItem({ type: "other" })]), "p1"),
    null,
  );
});

test("open scope keeps open and to-verify items, all adds lifted", () => {
  const items = parsePvItemsEnvelope(
    envelope([
      rawItem({ id: 1, status_group: "open" }),
      rawItem({ id: 2, status_group: "to_verify" }),
      rawItem({ id: 3, status_group: "lifted" }),
    ]),
    "p1",
  )!.items;
  assert.deepEqual(
    filterByScope(items, "open").map((i) => i.id),
    [1, 2],
  );
  assert.equal(filterByScope(items, "all").length, 3);
});

test("groups by company with empty companies last as Non assigné", () => {
  const groups = groupByCompany([
    { contractorName: null },
    { contractorName: "Zinc SA" },
    { contractorName: "  " },
    { contractorName: "Alu SARL" },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.company, g.items.length]),
    [
      ["Alu SARL", 1],
      ["Zinc SA", 1],
      [UNASSIGNED_COMPANY, 2],
    ],
  );
});

test("local captures already listed by ARCHIDOC are not shown twice", () => {
  const local = (localId: string, over: Record<string, unknown> = {}) => ({
    localId,
    projectId: "p1",
    syncState: "pending",
    type: "reserve" as const,
    title: localId,
    location: null,
    contractorName: null,
    severity: null,
    mediaCount: 0,
    createdAt: "2026-12-01T00:00:00Z",
    ...over,
  });
  const rows = pendingLocalRows(
    [{ localId: "snag_a" }, { localId: null }],
    [
      local("snag_a"),
      local("snag_b"),
      local("snag_c", { projectId: "other" }),
      local("snag_d", { syncState: "complete" }),
    ],
    "p1",
  );
  assert.deepEqual(
    rows.map((r) => r.localId),
    ["snag_b"],
  );
  assert.equal("syncState" in rows[0], false);
});

test("freshness label covers minutes, hours and older dates", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(
    freshnessLabel("2026-12-10T11:59:40Z", now),
    "Mis à jour à l’instant",
  );
  assert.equal(
    freshnessLabel("2026-12-10T11:55:00Z", now),
    "Mis à jour il y a 5 min",
  );
  assert.equal(
    freshnessLabel("2026-12-10T09:00:00Z", now),
    "Mis à jour il y a 3 h",
  );
  assert.match(
    freshnessLabel("2026-12-01T09:00:00Z", now),
    /^Mis à jour le 01\/12\/2026/,
  );
  assert.equal(freshnessLabel("nope", now), "Date de mise à jour inconnue");
});

test("API requests every item and classifies failures", async () => {
  const { fetchPvItems } = await load();
  const calls = respond(envelope([rawItem()]));
  const env = await fetchPvItems("p1");
  assert.equal(env.items.length, 1);
  assert.match(calls[0], /\/api\/pv-items\/p1\?scope=all$/);

  respond({ error: "PV_ITEMS_UNAVAILABLE" }, 503);
  await assert.rejects(
    fetchPvItems("p1"),
    (e: any) => e.kind === "unavailable",
  );
  respond({ error: "PV_ITEMS_NOT_FOUND" }, 404);
  await assert.rejects(fetchPvItems("p1"), (e: any) => e.kind === "notFound");
  respond({ error: "PV_ITEMS_NOT_DEPLOYED" }, 404);
  await assert.rejects(
    fetchPvItems("p1"),
    (e: any) => e.kind === "notDeployed",
  );
  respond("<html>Cannot GET</html>", 404, "text/html");
  await assert.rejects(
    fetchPvItems("p1"),
    (e: any) => e.kind === "notDeployed",
  );
  respond(envelope([rawItem({ status_group: "weird" })]));
  await assert.rejects(
    fetchPvItems("p1"),
    (e: any) => e.kind === "unavailable",
  );
  globalThis.fetch = (async () => {
    throw new TypeError("network");
  }) as typeof fetch;
  await assert.rejects(
    fetchPvItems("p1"),
    (e: any) => e.kind === "unavailable",
  );
});

test("media links are fetched per call and validated", async () => {
  const { fetchPvMediaUrl } = await load();
  const calls = respond({
    url: "https://s.example/a.jpg?sig=1",
    expires_in_seconds: 300,
  });
  assert.equal(
    await fetchPvMediaUrl("p1", 1, 0),
    "https://s.example/a.jpg?sig=1",
  );
  await fetchPvMediaUrl("p1", 1, 0);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /\/api\/pv-items\/p1\/1\/media\/0$/);
  respond({ url: "javascript:alert(1)" });
  await assert.rejects(fetchPvMediaUrl("p1", 1, 0));
});

test("a 503 is never an empty list; cached data is kept and marked stale", async () => {
  const { offlinePvItemsService, resolvePvView, PvItemsApiError } =
    await load();
  const unavailable = new PvItemsApiError("unavailable", "x");
  assert.equal(resolvePvView(null, unavailable).kind, "error");
  assert.equal(resolvePvView(null, null).kind, "loading");

  respond(envelope([rawItem()]));
  saved.length = 0;
  const entry = await offlinePvItemsService.refresh("p1");
  assert.equal(saved.length, 1);
  assert.ok(!JSON.stringify(saved).includes("http"));

  respond({ error: "PV_ITEMS_UNAVAILABLE" }, 503);
  await assert.rejects(offlinePvItemsService.refresh("p1"));
  const cached = await offlinePvItemsService.getCached("p1");
  assert.equal(cached?.cachedAt, entry.cachedAt);

  const view = resolvePvView(cached, unavailable);
  assert.equal(view.kind, "data");
  assert.equal(view.kind === "data" && view.stale, true);
  assert.equal(view.kind === "data" && view.envelope.items.length, 1);

  const fresh = resolvePvView(cached, null);
  assert.equal(fresh.kind === "data" && fresh.stale, false);

  // Not deployed / not found override any cache.
  assert.equal(
    resolvePvView(cached, new PvItemsApiError("notDeployed", "x")).kind,
    "error",
  );
});
