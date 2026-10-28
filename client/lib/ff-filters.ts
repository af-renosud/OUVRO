import type { FFCategory, FFFile, FFItem } from "../shared/ff";

export const ffCategories: Record<FFCategory, string> = {
  FIXTURE: "Équipements",
  COLOUR: "Couleurs",
  FINISH: "Finitions",
};
// A tagged room key cannot collide with a real reference, including "__whole".
export type FFRoomFilter =
  | { kind: "whole" }
  | { kind: "room"; reference: string };
export type FFFilters = {
  search: string;
  category: FFCategory | null;
  room: FFRoomFilter | null;
};
export type FFFacet = { key: string; label: string; count: number };
export const emptyFFFilters = (): FFFilters => ({
  search: "",
  category: null,
  room: null,
});
export const foldFF = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr")
    .trim();
export function ffTitle(item: FFItem) {
  return (
    item.title?.trim() ||
    item.description?.trim() ||
    [item.itemType?.name, item.manufacturer?.name, item.manufacturerRef]
      .filter(Boolean)
      .join(" · ") ||
    item.itemCode ||
    "Article sans désignation"
  );
}
export function ffLocation(item: FFItem) {
  if (item.appliesToWholeProject) return "Tout le projet";
  const entries = new Map(
    (item.roomRefs || []).map((reference) => [reference, reference]),
  );
  for (const room of item.rooms || [])
    entries.set(
      room.reference,
      room.label ? `${room.reference} · ${room.label}` : room.reference,
    );
  return [...entries.values()].join(", ") || "Pièce non renseignée";
}
export function roomKey(room: FFRoomFilter): string {
  return room.kind === "whole" ? "whole" : `room:${room.reference}`;
}
export function roomFromKey(key: string): FFRoomFilter {
  return key === "whole"
    ? { kind: "whole" }
    : { kind: "room", reference: key.slice(5) };
}
export function matchesFFRoom(
  item: FFItem,
  room: FFRoomFilter | null,
): boolean {
  if (!room) return true;
  if (item.appliesToWholeProject) return true;
  return (
    room.kind === "room" &&
    !!(
      item.roomRefs?.includes(room.reference) ||
      item.rooms?.some((entry) => entry.reference === room.reference)
    )
  );
}
export function filterFFItems(
  items: readonly FFItem[],
  filters: FFFilters,
): FFItem[] {
  const words = foldFF(filters.search).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filters.category && item.itemCategory !== filters.category)
      return false;
    if (!matchesFFRoom(item, filters.room)) return false;
    const text = foldFF(
      [
        ffTitle(item),
        item.itemCode,
        item.description,
        item.manufacturer?.name,
        item.supplier?.name,
        item.manufacturerRef,
        item.supplierRef,
        item.dimensions,
        item.colour,
        item.itemType?.name,
        item.itemType?.code,
        ffLocation(item),
        ffCategories[item.itemCategory],
      ]
        .filter(Boolean)
        .join(" "),
    );
    return words.every((word) => text.includes(word));
  });
}
/** Facets ignore their own selection, not the other criteria. Room counts overlap
 * intentionally: whole-project articles apply to each individual room. */
export function buildFFFacets(items: readonly FFItem[], filters: FFFilters) {
  const categories = (Object.keys(ffCategories) as FFCategory[]).map(
    (category) => ({
      key: category,
      label: ffCategories[category],
      count: filterFFItems(items, { ...filters, category }).length,
    }),
  );
  const labels = new Map<string, string>();
  for (const item of items) {
    for (const ref of item.roomRefs || [])
      if (!labels.has(ref)) labels.set(ref, ref);
    for (const room of item.rooms || [])
      if (room.label || !labels.has(room.reference))
        labels.set(
          room.reference,
          room.label ? `${room.reference} · ${room.label}` : room.reference,
        );
  }
  const rooms: FFFacet[] = [...labels]
    .map(([reference, label]) => ({
      key: roomKey({ kind: "room", reference }),
      label,
      count: filterFFItems(items, {
        ...filters,
        room: { kind: "room", reference },
      }).length,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr", { numeric: true }));
  if (items.some((item) => item.appliesToWholeProject))
    rooms.unshift({
      key: "whole",
      label: "Tout le projet",
      count: filterFFItems(items, { ...filters, room: { kind: "whole" } })
        .length,
    });
  return {
    categories,
    rooms,
    categoryTotal: filterFFItems(items, { ...filters, category: null }).length,
    roomTotal: filterFFItems(items, { ...filters, room: null }).length,
  };
}
export function groupFFFiles(files: readonly FFFile[] | null) {
  return {
    documents: (files || []).filter((file) => file.kind === "attachment"),
    images: (files || []).filter((file) => file.kind !== "attachment"),
  };
}
export const hasFFFilters = (filters: FFFilters) =>
  !!(filters.search.trim() || filters.category || filters.room);
export type FFBrowseState = {
  projectId: string;
  mode: "discovery" | "results";
  draft: FFFilters;
  applied: FFFilters;
};
export const initialFFState = (projectId: string): FFBrowseState => ({
  projectId,
  mode: "discovery",
  draft: emptyFFFilters(),
  applied: emptyFFFilters(),
});
export type FFBrowseAction =
  | { type: "edit"; filters: FFFilters }
  | { type: "apply" | "viewAll" | "modify" | "reset" }
  | { type: "project"; projectId: string }
  | { type: "remove"; field: keyof FFFilters };
export function ffBrowseReducer(
  state: FFBrowseState,
  action: FFBrowseAction,
): FFBrowseState {
  switch (action.type) {
    case "project":
      return action.projectId === state.projectId
        ? state
        : initialFFState(action.projectId);
    case "reset":
      return initialFFState(state.projectId);
    case "edit":
      return { ...state, draft: action.filters };
    case "apply":
      return hasFFFilters(state.draft)
        ? { ...state, applied: { ...state.draft }, mode: "results" }
        : state;
    case "viewAll":
      return { ...initialFFState(state.projectId), mode: "results" };
    case "modify":
      return { ...state, mode: "discovery", draft: { ...state.applied } };
    case "remove": {
      const filters = {
        ...state.applied,
        [action.field]: action.field === "search" ? "" : null,
      };
      return {
        ...state,
        applied: filters,
        draft: { ...filters },
        mode: "results",
      };
    }
  }
}
