import assert from "node:assert/strict";
import { test } from "node:test";
import {
  groupPlans,
  parsePlanSnapshot,
  PlanSnapshotCache,
  type PlanSnapshot,
} from "../plan-categories";
import type { ArchidocFileResponse } from "../archidoc-types";

function file(
  id: string,
  extra: Partial<ArchidocFileResponse> = {},
): ArchidocFileResponse {
  return {
    object_id: id,
    object_name: id,
    original_name: "plan.pdf",
    content_type: "application/pdf",
    size: 100,
    project_id: "p1",
    category: "plans",
    uploaded_at: "2026-10-29",
    ...extra,
  };
}
function snapshot(files: ArchidocFileResponse[]) {
  return parsePlanSnapshot({ files }, "p1");
}
function storage() {
  const entries = new Map<string, string>();
  return {
    entries,
    async getItem(key: string) {
      return entries.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      entries.set(key, value);
    },
    async removeItem(key: string) {
      entries.delete(key);
    },
  };
}
const outage = async (): Promise<PlanSnapshot> => {
  throw new Error("offline");
};

test("old and empty responses render unclassified or empty sections", () => {
  assert.deepEqual(groupPlans(snapshot([]), "p1"), []);
  const sections = groupPlans(
    snapshot([file("a"), file("b", { plan_category_id: null })]),
    "p1",
  );
  assert.equal(sections.length, 1);
  assert.equal(sections[0].title, "Non classé");
  assert.equal(sections[0].data.length, 2);
  assert.equal(parsePlanSnapshot([file("a")], "p1").files.length, 1);
});

test("groups by category identity, never by filename or label; orders known groups", () => {
  const data = snapshot([
    file("a", {
      plan_category_id: "a",
      plan_category_label: "Structure",
      plan_category_order: 2,
      plan_category_active: true,
    }),
    file("b", {
      plan_category_id: "b",
      plan_category_label: "Structure",
      plan_category_order: 1,
      plan_category_active: true,
    }),
    file("c", {
      plan_category_id: "c",
      plan_category_label: "Électricité",
      plan_category_order: 2,
      plan_category_active: true,
    }),
  ]);
  const sections = groupPlans(data, "p1");
  assert.equal(sections.length, 3);
  assert.deepEqual(
    sections.map((s) => s.data[0].objectId),
    ["b", "c", "a"],
  );
  assert.ok(sections.every((s) => s.data[0].category === "plans"));
});

test("retired, unknown and unclassified files stay visible after known groups", () => {
  const data = snapshot([
    file("retired", {
      plan_category_id: "old",
      plan_category_label: "Ancien",
      plan_category_order: 0,
      plan_category_active: false,
    }),
    file("unknown", {
      plan_category_id: "unknown",
      plan_category_label: "Sauvegardé",
    }),
    file("none"),
    file("active", {
      plan_category_id: "new",
      plan_category_label: "Structure",
      plan_category_order: 5,
      plan_category_active: true,
    }),
  ]);
  const sections = groupPlans(data, "p1");
  assert.equal(sections[0].data[0].objectId, "active");
  assert.equal(sections.flatMap((s) => s.data).length, 4);
  assert.deepEqual(
    new Set(sections.map((s) => s.title)),
    new Set(["Ancien", "Sauvegardé", "Non classé", "Structure"]),
  );
});

test("catalog and file identities are scoped to selected project; empty categories omitted", () => {
  const data = parsePlanSnapshot(
    {
      files: [
        file("one", { plan_category_id: "same" }),
        file("other", { project_id: "p2", plan_category_id: "same" }),
      ],
      plan_categories: [
        {
          project_id: "p2",
          id: "same",
          label: "Wrong project",
          order: 0,
          active: true,
        },
        {
          project_id: "p1",
          id: "same",
          label: "Correct",
          order: 1,
          active: true,
        },
        {
          project_id: "p1",
          id: "empty",
          label: "Empty",
          order: 2,
          active: true,
        },
      ],
    },
    "p1",
  );
  const sections = groupPlans(data, "p1");
  assert.equal(sections.length, 1);
  assert.equal(sections[0].title, "Correct");
  assert.deepEqual(
    sections[0].data.map((f) => f.objectId),
    ["one"],
  );
});

test("file metadata takes precedence and retired catalog cannot hide files", () => {
  const data = snapshot([
    file("one", {
      plan_category_id: "a",
      plan_category_label: "Saved label",
      plan_category_order: 7,
      plan_category_active: false,
    }),
  ]);
  data.categories = [
    { project_id: "p1", id: "a", label: "Catalog", order: 1, active: true },
  ];
  const [section] = groupPlans(data, "p1");
  assert.equal(section.title, "Saved label");
  assert.equal(section.order, 7);
  assert.equal(section.known, false);
  assert.equal(section.data.length, 1);
});

test("refresh saves renames and reassignments, including catalog, across restart", async () => {
  const store = storage();
  const cache = new PlanSnapshotCache(store);
  await cache.load("p1", async () =>
    snapshot([file("a", { plan_category_id: "old" })]),
  );
  const next = snapshot([
    file("a", {
      plan_category_id: "new",
      plan_category_label: "Renamed",
      plan_category_active: true,
    }),
  ]);
  next.categories = [
    { project_id: "p1", id: "new", label: "Renamed", order: 1, active: true },
  ];
  await cache.load("p1", async () => next);
  const offline = await new PlanSnapshotCache(store).load("p1", outage);
  assert.equal(offline.fromCache, true);
  assert.deepEqual(offline.categories, next.categories);
  assert.equal(groupPlans(offline, "p1")[0].title, "Renamed");
  assert.equal(offline.files[0].objectId, "a");
  await assert.rejects(cache.load("p2", outage), /offline/);
});

test("empty successful refresh replaces previously saved files", async () => {
  const store = storage();
  const cache = new PlanSnapshotCache(store);
  await cache.load("p1", async () => snapshot([file("a")]));
  await cache.load("p1", async () => snapshot([]));
  assert.deepEqual((await cache.load("p1", outage)).files, []);
});

test("denied access removes cached data and cannot fall back on later failures", async () => {
  for (const status of [401, 403, 404]) {
    const store = storage();
    const cache = new PlanSnapshotCache(store);
    await cache.load("p1", async () => snapshot([file("a")]));
    await assert.rejects(
      cache.load("p1", async () => {
        throw Object.assign(new Error("denied"), { status });
      }),
      /denied/,
    );
    await assert.rejects(cache.load("p1", outage), /offline/);
    await assert.rejects(
      new PlanSnapshotCache(store).load("p1", outage),
      /offline/,
    );
  }
});

test("corrupt cache and failed writes are not reported as saved data", async () => {
  const store = storage();
  store.entries.set("ouvro_plans_v1:p1", "broken");
  await assert.rejects(
    new PlanSnapshotCache(store).load("p1", outage),
    /offline/,
  );
  const cache = new PlanSnapshotCache({
    ...store,
    async setItem() {
      throw new Error("full");
    },
  });
  const result = await cache.load("p1", async () => snapshot([file("a")]));
  assert.equal(result.persisted, false);
  assert.equal(result.files.length, 1);
});

test("concurrent refreshes share one read", async () => {
  const cache = new PlanSnapshotCache(storage());
  let reads = 0;
  const fetcher = async () => {
    reads++;
    return snapshot([file("a")]);
  };
  const [one, two] = await Promise.all([
    cache.load("p1", fetcher),
    cache.load("p1", fetcher),
  ]);
  assert.equal(reads, 1);
  assert.deepEqual(one, two);
});
