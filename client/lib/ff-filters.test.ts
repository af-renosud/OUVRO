import test from "node:test";
import assert from "node:assert/strict";
import type { FFFile, FFItem } from "../shared/ff";
import {
  buildFFFacets,
  emptyFFFilters,
  ffBrowseReducer,
  ffLocation,
  filterFFItems,
  groupFFFiles,
  initialFFState,
  roomFromKey,
  roomKey,
} from "./ff-filters";

function item(id: number, change: Partial<FFItem> = {}): FFItem {
  return {
    id,
    projectId: "p1",
    itemCategory: "FIXTURE",
    title: "Applique orientable",
    description: null,
    manufacturer: { id: 9, name: "Atelier Éclat" },
    supplier: null,
    manufacturerRef: "AE-27",
    supplierRef: null,
    dimensions: null,
    colour: null,
    productLink: null,
    mediaLink: null,
    files: null,
    itemCode: `EQ-${id}`,
    itemType: null,
    specification: null,
    decisionStatus: "UNCONFIRMED",
    orderStatus: null,
    isDraft: true,
    isVerified: false,
    dataSheetStatus: null,
    appliesToWholeProject: false,
    roomRefs: ["R1"],
    rooms: [{ reference: "R1", label: "Entrée" }],
    options: null,
    updatedAt: null,
    ...change,
  };
}
const items = [
  item(1),
  item(2, {
    itemCategory: "FINISH",
    title: "Enduit minéral",
    roomRefs: ["R2"],
    rooms: [{ reference: "R2", label: "Entrée" }],
  }),
  item(3, {
    itemCategory: "COLOUR",
    title: "Teinte murale",
    appliesToWholeProject: true,
    roomRefs: null,
    rooms: null,
  }),
  item(4, { roomRefs: null, rooms: null }),
];
test("search is accent-insensitive, multiword and combines category + room without hiding drafts", () => {
  assert.deepEqual(
    filterFFItems(items, {
      search: "ECLAT AE-27",
      category: "FIXTURE",
      room: { kind: "room", reference: "R1" },
    }).map((entry) => entry.id),
    [1],
  );
  assert.equal(
    filterFFItems(items, { search: "enduit", category: "FIXTURE", room: null })
      .length,
    0,
  );
  assert.deepEqual(
    filterFFItems(items, emptyFFFilters()).map((entry) => entry.id),
    [1, 2, 3, 4],
  );
});
test("room identity uses reference not label, merges both room sources, includes whole-project matches", () => {
  assert.deepEqual(
    filterFFItems(items, {
      ...emptyFFFilters(),
      room: { kind: "room", reference: "R1" },
    }).map((entry) => entry.id),
    [1, 3],
  );
  assert.deepEqual(
    filterFFItems(items, {
      ...emptyFFFilters(),
      room: { kind: "room", reference: "R2" },
    }).map((entry) => entry.id),
    [2, 3],
  );
  assert.deepEqual(
    filterFFItems(items, { ...emptyFFFilters(), room: { kind: "whole" } }).map(
      (entry) => entry.id,
    ),
    [3],
  );
  const merged = item(5, {
    roomRefs: ["R3"],
    rooms: [{ reference: "R4", label: "Bureau" }],
  });
  assert.equal(
    filterFFItems([merged], {
      ...emptyFFFilters(),
      room: { kind: "room", reference: "R3" },
    }).length,
    1,
  );
  assert.equal(
    filterFFItems([merged], {
      ...emptyFFFilters(),
      room: { kind: "room", reference: "R4" },
    }).length,
    1,
  );
  assert.equal(ffLocation(merged), "R3, R4 · Bureau");
});
test("room keys cannot collide with whole-project sentinel or equal room labels", () => {
  for (const reference of ["__whole", "whole", "room:R1", ""]) {
    const room = { kind: "room" as const, reference };
    assert.deepEqual(roomFromKey(roomKey(room)), room);
    assert.notEqual(roomKey(room), roomKey({ kind: "whole" }));
  }
  assert.equal(
    buildFFFacets(items, emptyFFFilters()).rooms.filter((entry) =>
      entry.label.includes("Entrée"),
    ).length,
    2,
  );
});
test("contextual counts ignore own selection, respect all other filters, and never sum overlapping room counts", () => {
  const filters = {
    search: "",
    category: "FIXTURE" as const,
    room: { kind: "room" as const, reference: "R1" },
  };
  const facets = buildFFFacets(items, filters);
  assert.deepEqual(
    facets.categories.map((entry) => entry.count),
    [1, 1, 0],
  );
  assert.equal(facets.rooms.find((entry) => entry.key === "room:R2")?.count, 0);
  assert.equal(facets.categoryTotal, 2);
  assert.equal(facets.roomTotal, 2);
  const unfiltered = buildFFFacets(items, emptyFFFilters());
  assert.equal(unfiltered.roomTotal, 4);
  assert.equal(
    unfiltered.rooms.reduce((sum, entry) => sum + entry.count, 0),
    5,
  );
  const searched = buildFFFacets(items, { ...filters, search: "enduit" });
  assert.equal(searched.categoryTotal, 0);
  assert.equal(searched.roomTotal, 0);
});
test("discovery requires apply; modifying/back retains applied state; draft edits do not leak", () => {
  const start = initialFFState("p1");
  assert.equal(ffBrowseReducer(start, { type: "apply" }), start);
  const edited = ffBrowseReducer(start, {
    type: "edit",
    filters: {
      search: "éclat",
      category: "FIXTURE",
      room: { kind: "room", reference: "R1" },
    },
  });
  assert.equal(edited.mode, "discovery");
  assert.deepEqual(edited.applied, emptyFFFilters());
  const applied = ffBrowseReducer(edited, { type: "apply" });
  assert.equal(applied.mode, "results");
  const modified = ffBrowseReducer(applied, { type: "modify" });
  assert.deepEqual(modified.draft, applied.applied);
  const next = ffBrowseReducer(modified, {
    type: "edit",
    filters: { ...modified.draft, search: "autre" },
  });
  assert.equal(next.applied.search, "éclat");
  assert.equal(
    ffBrowseReducer(applied, { type: "project", projectId: "p1" }),
    applied,
  );
});
test("reset and project change clear session; view all is explicit; chip removal preserves other criteria", () => {
  const start = initialFFState("p1");
  const applied = ffBrowseReducer(
    ffBrowseReducer(start, {
      type: "edit",
      filters: { search: "applique", category: "FIXTURE", room: null },
    }),
    { type: "apply" },
  );
  const removed = ffBrowseReducer(applied, {
    type: "remove",
    field: "category",
  });
  assert.equal(removed.applied.search, "applique");
  assert.equal(removed.applied.category, null);
  assert.deepEqual(ffBrowseReducer(applied, { type: "reset" }), start);
  assert.deepEqual(
    ffBrowseReducer(applied, { type: "project", projectId: "p2" }),
    initialFFState("p2"),
  );
  const all = ffBrowseReducer(applied, { type: "viewAll" });
  assert.equal(all.mode, "results");
  assert.deepEqual(all.applied, emptyFFFilters());
});
test("documents are attachments, not image kinds or filenames; unavailable files remain visible", () => {
  const file = (
    id: string,
    kind: FFFile["kind"],
    name: string,
    available = true,
  ): FFFile => ({ id, kind, name, available, size: null });
  const files = [
    file("d1", "attachment", "Fiche-AE27.pdf"),
    file("d2", "attachment", "Plan.jpg", false),
    file("i1", "main_image", "Photo.pdf"),
    file("i2", "reference_image", "Vue.jpg"),
    file("i3", "colour_image", "Teinte.png"),
    file("i4", "finish_image", "Texture.png"),
  ];
  const grouped = groupFFFiles(files);
  assert.deepEqual(
    grouped.documents.map((entry) => entry.id),
    ["d1", "d2"],
  );
  assert.deepEqual(
    grouped.images.map((entry) => entry.id),
    ["i1", "i2", "i3", "i4"],
  );
  assert.equal(grouped.documents[1].available, false);
  assert.deepEqual(groupFFFiles(null), { documents: [], images: [] });
  assert.equal(files.length, 6);
});
