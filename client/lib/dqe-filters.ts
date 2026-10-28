import type { DQEItem } from "./archidoc-types";

// A tagged value keeps "unassigned" distinct from every real contractor ID.
export type ContractorFilter =
  | { kind: "unassigned" }
  | { kind: "assigned"; id: string };
export type DQEFilters = {
  search: string;
  lot: string | null;
  contractor: ContractorFilter | null;
};
export type DQEFacet = { key: string; label: string; count: number };
export const emptyDQEFilters = (): DQEFilters => ({
  search: "",
  lot: null,
  contractor: null,
});

export function normalizeDQESearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .trim();
}

export function itemContractorId(
  item: DQEItem,
  assignments: Readonly<Record<string, string>>,
): string | null {
  return item.assignedContractorId || assignments[item.lotCode] || null;
}

export function contractorKey(id: string | null): string {
  return id === null ? "unassigned" : `assigned:${id}`;
}

export function contractorFromKey(key: string): ContractorFilter {
  return key === "unassigned"
    ? { kind: "unassigned" }
    : { kind: "assigned", id: key.slice("assigned:".length) };
}

export function contractorLabel(
  id: string | null,
  names: ReadonlyMap<string, string>,
): string {
  if (id === null) return "Non attribué";
  return names.get(id)?.trim() || `Nom indisponible · ${id}`;
}

export function hasDQEFilters(filters: DQEFilters): boolean {
  return !!(
    filters.search.trim() ||
    filters.lot !== null ||
    filters.contractor
  );
}

export function filterDQEItems(
  items: readonly DQEItem[],
  assignments: Readonly<Record<string, string>>,
  filters: DQEFilters,
): DQEItem[] {
  const words = normalizeDQESearch(filters.search).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filters.lot !== null && item.lotCode !== filters.lot) return false;
    const id = itemContractorId(item, assignments);
    if (filters.contractor?.kind === "unassigned" && id !== null) return false;
    if (filters.contractor?.kind === "assigned" && id !== filters.contractor.id)
      return false;
    // Only references present in the existing contract. Zone is not a room.
    const text = normalizeDQESearch(
      [item.description, item.id, item.lotCode, item.stageCode || ""].join(" "),
    );
    return words.every((word) => text.includes(word));
  });
}

/** Each facet ignores its own selection, but respects search + the other facet. */
export function buildDQEFacets(
  items: readonly DQEItem[],
  assignments: Readonly<Record<string, string>>,
  filters: DQEFilters,
  names: ReadonlyMap<string, string>,
): { lots: DQEFacet[]; contractors: DQEFacet[] } {
  const lots = new Map<string, DQEFacet>();
  const contractors = new Map<string, DQEFacet>();
  items.forEach((item) => {
    lots.set(item.lotCode, {
      key: item.lotCode,
      label: item.lotCode ? `Lot ${item.lotCode}` : "Lot non renseigné",
      count: 0,
    });
    const id = itemContractorId(item, assignments);
    contractors.set(contractorKey(id), {
      key: contractorKey(id),
      label: contractorLabel(id, names),
      count: 0,
    });
  });
  filterDQEItems(items, assignments, { ...filters, lot: null }).forEach(
    (item) => {
      lots.get(item.lotCode)!.count += 1;
    },
  );
  filterDQEItems(items, assignments, { ...filters, contractor: null }).forEach(
    (item) => {
      contractors.get(
        contractorKey(itemContractorId(item, assignments)),
      )!.count += 1;
    },
  );
  const sorted = (values: Map<string, DQEFacet>) =>
    Array.from(values.values()).sort((a, b) =>
      a.label.localeCompare(b.label, "fr", { numeric: true }),
    );
  return { lots: sorted(lots), contractors: sorted(contractors) };
}

export type DQEBrowseState = {
  projectId: string;
  mode: "discovery" | "results";
  draft: DQEFilters;
  applied: DQEFilters;
};
export function initialDQEState(projectId: string): DQEBrowseState {
  return {
    projectId,
    mode: "discovery",
    draft: emptyDQEFilters(),
    applied: emptyDQEFilters(),
  };
}
export type DQEBrowseAction =
  | { type: "edit"; filters: DQEFilters }
  | { type: "apply" }
  | { type: "viewAll" }
  | { type: "modify" }
  | { type: "reset" }
  | { type: "project"; projectId: string }
  | { type: "remove"; field: keyof DQEFilters };

export function dqeBrowseReducer(
  state: DQEBrowseState,
  action: DQEBrowseAction,
): DQEBrowseState {
  switch (action.type) {
    case "project":
      return action.projectId === state.projectId
        ? state
        : initialDQEState(action.projectId);
    case "reset":
      return initialDQEState(state.projectId);
    case "edit":
      return { ...state, draft: action.filters };
    case "apply":
      return hasDQEFilters(state.draft)
        ? { ...state, applied: { ...state.draft }, mode: "results" }
        : state;
    case "viewAll":
      return { ...initialDQEState(state.projectId), mode: "results" };
    case "modify":
      return { ...state, draft: { ...state.applied }, mode: "discovery" };
    case "remove": {
      const filters = {
        ...state.applied,
        [action.field]: action.field === "search" ? "" : null,
      };
      return {
        ...state,
        applied: filters,
        draft: filters,
        mode: hasDQEFilters(filters) ? "results" : "discovery",
      };
    }
  }
}
