import { test } from "node:test";
import assert from "node:assert/strict";
import type { DQEItem } from "../archidoc-types";
import {
  buildDQEFacets,
  contractorFromKey,
  contractorKey,
  contractorLabel,
  dqeBrowseReducer,
  emptyDQEFilters,
  filterDQEItems,
  initialDQEState,
  itemContractorId,
} from "../dqe-filters";

const items: DQEItem[] = [
  {
    id: "ref-01",
    description: "Étanchéité façade",
    lotCode: "01",
    stageCode: "EXÉ",
    quantity: 12.4,
    unit: "m²",
  },
  {
    id: "ref-02",
    description: "Béton armé",
    lotCode: "01",
    assignedContractorId: "direct",
    quantity: 3.2,
    unit: "m³",
  },
  {
    id: "ref-03",
    description: "Façade intérieure",
    lotCode: "02",
    assignedContractorId: "unknown",
    quantity: 7.3,
    unit: "m²",
  },
  {
    id: "ref-04",
    description: "Éclairage",
    lotCode: "03",
    quantity: 8,
    unit: "u",
    zone: "Cuisine",
    notes: "other text",
  },
  {
    id: "ref-05",
    description: "Peinture",
    lotCode: "",
    assignedContractorId: null,
    quantity: 6,
    unit: "m²",
  },
];
const assignments = { "01": "lot-contractor", unused: "outside-project" };
const names = new Map([
  ["direct", "Atelier Équinoxe"],
  ["lot-contractor", "Entreprise du lot"],
  ["global-only", "Not in project"],
]);
const all = emptyDQEFilters();
const ids = (filters = all) =>
  filterDQEItems(items, assignments, filters).map((item) => item.id);

test("lot and enterprise combine with direct assignment precedence, in either selection order", () => {
  assert.equal(itemContractorId(items[1], assignments), "direct");
  assert.deepEqual(
    ids({ ...all, lot: "01", contractor: { kind: "assigned", id: "direct" } }),
    ["ref-02"],
  );
  assert.deepEqual(
    ids({
      ...all,
      contractor: { kind: "assigned", id: "lot-contractor" },
      lot: "01",
    }),
    ["ref-01"],
  );
  assert.deepEqual(
    ids({ ...all, lot: "02", contractor: { kind: "assigned", id: "direct" } }),
    [],
  );
  assert.deepEqual(
    ids(),
    items.map((item) => item.id),
  );
});

test("search is case/accent insensitive, tokenized, and limited to descriptions/id/lot/stage", () => {
  assert.deepEqual(ids({ ...all, search: " ETANCHEITE FACADE " }), ["ref-01"]);
  assert.deepEqual(ids({ ...all, search: "exe" }), ["ref-01"]);
  assert.deepEqual(ids({ ...all, search: "REF-02" }), ["ref-02"]);
  assert.deepEqual(ids({ ...all, search: "01" }), ["ref-01", "ref-02"]);
  assert.deepEqual(ids({ ...all, search: "Cuisine" }), []);
  assert.deepEqual(ids({ ...all, search: "other text" }), []);
  assert.deepEqual(
    ids({ ...all, search: "  " }),
    items.map((item) => item.id),
  );
});

test("unassigned differs from unknown names, including blank names and IDs like sentinel strings", () => {
  assert.deepEqual(ids({ ...all, contractor: { kind: "unassigned" } }), [
    "ref-04",
    "ref-05",
  ]);
  assert.deepEqual(
    ids({ ...all, contractor: { kind: "assigned", id: "unknown" } }),
    ["ref-03"],
  );
  assert.equal(contractorLabel(null, names), "Non attribué");
  assert.equal(contractorLabel("unknown", names), "Nom indisponible · unknown");
  assert.equal(
    contractorLabel("blank", new Map([["blank", " "]])),
    "Nom indisponible · blank",
  );
  assert.notEqual(contractorKey(null), contractorKey("unassigned"));
  assert.deepEqual(contractorFromKey(contractorKey("unassigned")), {
    kind: "assigned",
    id: "unassigned",
  });
  assert.deepEqual(contractorFromKey(contractorKey(null)), {
    kind: "unassigned",
  });
});

test("facets use only current articles; counts respect search and other facet, not themselves", () => {
  const facets = buildDQEFacets(
    items,
    assignments,
    { ...all, lot: "01", search: "beton" },
    names,
  );
  assert.deepEqual(
    facets.lots.map((facet) => [facet.key, facet.count]),
    [
      ["01", 1],
      ["02", 0],
      ["03", 0],
      ["", 0],
    ],
  );
  assert.equal(
    facets.contractors.find((facet) => facet.key === contractorKey("direct"))
      ?.count,
    1,
  );
  assert.equal(
    facets.contractors.find(
      (facet) => facet.key === contractorKey("lot-contractor"),
    )?.count,
    0,
  );
  assert.equal(
    facets.contractors.some(
      (facet) =>
        facet.key.includes("global-only") ||
        facet.key.includes("outside-project"),
    ),
    false,
  );
  const combined = buildDQEFacets(
    items,
    assignments,
    { ...all, lot: "02", contractor: { kind: "assigned", id: "direct" } },
    names,
  );
  assert.equal(combined.lots.find((facet) => facet.key === "01")?.count, 1);
  assert.equal(
    combined.contractors.find((facet) => facet.key === contractorKey("unknown"))
      ?.count,
    1,
  );
  assert.equal(
    combined.contractors.find((facet) => facet.key === contractorKey("direct"))
      ?.count,
    0,
  );
});

test("facets preserve unknown and unassigned, empty lot, live names; empty project is empty", () => {
  const facets = buildDQEFacets(items, assignments, all, names);
  assert.equal(
    facets.contractors.find((facet) => facet.key === "unassigned")?.count,
    2,
  );
  assert.equal(
    facets.contractors.find((facet) => facet.key === contractorKey("unknown"))
      ?.label,
    "Nom indisponible · unknown",
  );
  const updated = buildDQEFacets(
    items,
    assignments,
    all,
    new Map([...names, ["unknown", "Nom actualisé"]]),
  );
  assert.equal(
    updated.contractors.find((facet) => facet.key === contractorKey("unknown"))
      ?.label,
    "Nom actualisé",
  );
  assert.deepEqual(ids({ ...all, lot: "" }), ["ref-05"]);
  assert.deepEqual(buildDQEFacets([], {}, all, names), {
    lots: [],
    contractors: [],
  });
});

test("selection labels can be searched without accents using the same normalization as item search", async () => {
  const { normalizeDQESearch } = await import("../dqe-filters");
  assert.equal(
    normalizeDQESearch("Atelier Équinoxe").includes(
      normalizeDQESearch("EQUINOXE"),
    ),
    true,
  );
});

test("explicit apply, back/modify retention, reset, view-all, and project change", () => {
  const initial = initialDQEState("project-a");
  assert.equal(initial.mode, "discovery");
  assert.equal(dqeBrowseReducer(initial, { type: "apply" }), initial);
  const draft = dqeBrowseReducer(initial, {
    type: "edit",
    filters: { ...all, search: "béton", lot: "01" },
  });
  assert.equal(draft.mode, "discovery");
  assert.deepEqual(draft.applied, all);
  const applied = dqeBrowseReducer(draft, { type: "apply" });
  assert.equal(applied.mode, "results");
  const back = dqeBrowseReducer(applied, { type: "modify" });
  assert.deepEqual(back.draft, applied.applied);
  assert.equal(back.mode, "discovery");
  const removed = dqeBrowseReducer(applied, {
    type: "remove",
    field: "search",
  });
  assert.equal(removed.mode, "results");
  assert.equal(
    dqeBrowseReducer(removed, { type: "remove", field: "lot" }).mode,
    "discovery",
  );
  assert.deepEqual(dqeBrowseReducer(applied, { type: "reset" }), initial);
  assert.equal(dqeBrowseReducer(initial, { type: "viewAll" }).mode, "results");
  assert.deepEqual(
    dqeBrowseReducer(applied, { type: "project", projectId: "project-b" }),
    initialDQEState("project-b"),
  );
  assert.equal(
    dqeBrowseReducer(applied, { type: "project", projectId: "project-a" }),
    applied,
  );
});

test("search alone applies, edits do not mutate applied filters, and full resets remove enterprise selection", () => {
  const initial = initialDQEState("project-a");
  const searchOnly = dqeBrowseReducer(
    dqeBrowseReducer(initial, {
      type: "edit",
      filters: { ...all, search: "façade" },
    }),
    { type: "apply" },
  );
  assert.equal(searchOnly.mode, "results");
  assert.deepEqual(ids(searchOnly.applied), ["ref-01", "ref-03"]);
  const editing = dqeBrowseReducer(searchOnly, {
    type: "edit",
    filters: {
      ...all,
      search: "éclairage",
      contractor: { kind: "unassigned" },
    },
  });
  assert.equal(editing.applied.search, "façade");
  const applied = dqeBrowseReducer(editing, { type: "apply" });
  assert.deepEqual(ids(applied.applied), ["ref-04"]);
  assert.deepEqual(dqeBrowseReducer(applied, { type: "reset" }).draft, all);
  assert.deepEqual(dqeBrowseReducer(applied, { type: "viewAll" }).applied, all);
  assert.deepEqual(
    dqeBrowseReducer(applied, { type: "project", projectId: "project-b" })
      .draft,
    all,
  );
});
