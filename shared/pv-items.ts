/**
 * ARCHIDOC read-only réserves & défauts feed (contract version 1).
 *
 * Upstream is snake_case. Both the OUVRO server (strict shape check before
 * forwarding) and the client (mapping + offline cache) use this module, so the
 * contract is enforced in exactly one place. Optional fields proposed during
 * contract review (counts, generated_at, lot_name, size_bytes) are accepted
 * when present and never required.
 */

export const PV_ITEM_TYPES = ["reserve", "defaut"] as const;
export const PV_ITEM_SCOPES = ["open", "all"] as const;
export const PV_ITEM_SEVERITIES = ["minor", "major", "critical"] as const;
export const PV_STATUS_GROUPS = ["open", "to_verify", "lifted"] as const;
export const PV_MEDIA_TYPES = ["photo", "video", "audio"] as const;

export type PvItemType = (typeof PV_ITEM_TYPES)[number];
export type PvItemScope = (typeof PV_ITEM_SCOPES)[number];
export type PvItemSeverity = (typeof PV_ITEM_SEVERITIES)[number];
export type PvStatusGroup = (typeof PV_STATUS_GROUPS)[number];
export type PvMediaType = (typeof PV_MEDIA_TYPES)[number];

export type PvItemMedia = {
  index: number;
  fileName: string | null;
  mimeType: string | null;
  mediaType: PvMediaType;
  durationSeconds: number | null;
  sizeBytes: number | null;
};

export type PvItem = {
  id: number;
  type: PvItemType;
  title: string;
  description: string | null;
  location: string | null;
  lotCode: string | null;
  lotName: string | null;
  contractorId: string | null;
  contractorName: string | null;
  severity: PvItemSeverity | null;
  /** Raw ARCHIDOC status; unknown values are shown with a neutral badge. */
  status: string;
  statusGroup: PvStatusGroup;
  inFormalPv: boolean;
  dueDate: string | null;
  legalDeadline: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  origin: "ouvro" | "archidoc";
  localId: string | null;
  media: PvItemMedia[];
};

export type PvItemsEnvelope = {
  version: 1;
  projectId: string;
  total: number;
  generatedAt: string | null;
  items: PvItem[];
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const optString = (v: unknown) => v == null || typeof v === "string";
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v : null;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);

function validMedia(m: unknown): boolean {
  return (
    isRecord(m) &&
    Number.isSafeInteger(m.index) &&
    (m.index as number) >= 0 &&
    oneOf(PV_MEDIA_TYPES, m.media_type) &&
    optString(m.file_name) &&
    optString(m.mime_type) &&
    (m.duration_seconds == null ||
      (typeof m.duration_seconds === "number" && m.duration_seconds >= 0)) &&
    (m.size_bytes == null ||
      (typeof m.size_bytes === "number" && m.size_bytes >= 0))
  );
}

function validItem(i: unknown): boolean {
  return (
    isRecord(i) &&
    Number.isSafeInteger(i.id) &&
    oneOf(PV_ITEM_TYPES, i.type) &&
    typeof i.title === "string" &&
    typeof i.status === "string" &&
    oneOf(PV_STATUS_GROUPS, i.status_group) &&
    (i.severity == null || oneOf(PV_ITEM_SEVERITIES, i.severity)) &&
    (i.in_formal_pv == null || typeof i.in_formal_pv === "boolean") &&
    (i.origin == null || oneOf(["ouvro", "archidoc"] as const, i.origin)) &&
    [
      "description",
      "location",
      "lot_code",
      "lot_name",
      "contractor_name",
      "due_date",
      "legal_deadline",
      "created_at",
      "updated_at",
      "local_id",
    ].every((k) => optString(i[k])) &&
    (i.contractor_id == null ||
      typeof i.contractor_id === "string" ||
      typeof i.contractor_id === "number") &&
    Array.isArray(i.media) &&
    i.media.every(validMedia)
  );
}

/** Strict structural check of the raw upstream body (server and client). */
export function isValidPvItemsBody(body: unknown, projectId: string): boolean {
  return (
    isRecord(body) &&
    body.version === 1 &&
    String(body.project_id) === projectId &&
    Array.isArray(body.items) &&
    body.total === body.items.length &&
    optString(body.generated_at) &&
    body.items.every(validItem)
  );
}

/** Maps a validated upstream body to camelCase. Returns null when invalid. */
export function parsePvItemsEnvelope(
  body: unknown,
  projectId: string,
): PvItemsEnvelope | null {
  if (!isValidPvItemsBody(body, projectId)) return null;
  const b = body as Record<string, any>;
  return {
    version: 1,
    projectId,
    total: b.total,
    generatedAt: str(b.generated_at),
    items: (b.items as Record<string, any>[]).map((i) => ({
      id: i.id,
      type: i.type,
      title: i.title,
      description: str(i.description),
      location: str(i.location),
      lotCode: str(i.lot_code),
      lotName: str(i.lot_name),
      contractorId: i.contractor_id == null ? null : String(i.contractor_id),
      contractorName: str(i.contractor_name),
      severity: i.severity ?? null,
      status: i.status,
      statusGroup: i.status_group,
      inFormalPv: i.in_formal_pv === true,
      dueDate: str(i.due_date),
      legalDeadline: str(i.legal_deadline),
      createdAt: str(i.created_at),
      updatedAt: str(i.updated_at),
      origin: i.origin === "ouvro" ? "ouvro" : "archidoc",
      localId: str(i.local_id),
      media: (i.media as Record<string, any>[])
        .map((m) => ({
          index: m.index,
          fileName: str(m.file_name),
          mimeType: str(m.mime_type),
          mediaType: m.media_type,
          durationSeconds:
            typeof m.duration_seconds === "number" ? m.duration_seconds : null,
          sizeBytes: typeof m.size_bytes === "number" ? m.size_bytes : null,
        }))
        .sort((a, b) => a.index - b.index),
    })),
  };
}

/** Validates the per-file temporary-link response. */
export function parsePvMediaLink(
  body: unknown,
): { url: string; expiresInSeconds: number | null } | null {
  if (!isRecord(body) || typeof body.url !== "string") return null;
  try {
    const url = new URL(body.url);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null;
  } catch {
    return null;
  }
  return {
    url: body.url,
    expiresInSeconds:
      typeof body.expires_in_seconds === "number"
        ? body.expires_in_seconds
        : null,
  };
}

// ── Presentation helpers (pure, testable) ───────────────────────────────────

export const UNASSIGNED_COMPANY = "Non assigné";

export const PV_STATUS_LABELS: Record<string, string> = {
  identified: "Identifié",
  notified: "Notifié",
  in_progress: "En cours",
  disputed: "Contesté",
  resolved: "Résolu",
  verified: "Vérifié",
  closed: "Levé",
};

export const PV_SEVERITY_LABELS: Record<PvItemSeverity, string> = {
  minor: "Mineur",
  major: "Majeur",
  critical: "Critique",
};

export function pvStatusLabel(status: string): string {
  return PV_STATUS_LABELS[status] ?? status;
}

/** "Ouverts" = open + waiting to be checked; "Tous" also includes lifted. */
export function filterByScope<T extends { statusGroup: PvStatusGroup }>(
  items: T[],
  scope: PvItemScope,
): T[] {
  return scope === "all"
    ? items
    : items.filter((i) => i.statusGroup !== "lifted");
}

export function groupByCompany<T extends { contractorName: string | null }>(
  items: T[],
): { company: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.contractorName?.trim() || UNASSIGNED_COMPANY;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return Array.from(groups, ([company, list]) => ({
    company,
    items: list,
  })).sort((a, b) => {
    if (a.company === UNASSIGNED_COMPANY) return 1;
    if (b.company === UNASSIGNED_COMPANY) return -1;
    return a.company.localeCompare(b.company, "fr");
  });
}

/** A local snag capture that ARCHIDOC has not yet listed. */
export type PendingPvRow = {
  localId: string;
  type: PvItemType;
  title: string;
  location: string | null;
  contractorName: string | null;
  severity: PvItemSeverity | null;
  mediaCount: number;
  createdAt: string;
};

/**
 * Local captures whose localId already appears in the feed are dropped: the
 * ARCHIDOC version is authoritative. Completed local captures are also hidden
 * (they were sent; the feed will list them on its next refresh).
 */
export function pendingLocalRows(
  feed: { localId: string | null }[],
  local: (PendingPvRow & { projectId: string; syncState: string })[],
  projectId: string,
): PendingPvRow[] {
  const known = new Set(
    feed.map((i) => i.localId).filter((id): id is string => !!id),
  );
  return local
    .filter(
      (c) =>
        c.projectId === projectId &&
        c.syncState !== "complete" &&
        !known.has(c.localId),
    )
    .map(({ projectId: _p, syncState: _s, ...row }) => row);
}

/** Human freshness label for cached data, e.g. "Mis à jour il y a 5 min". */
export function freshnessLabel(cachedAt: string, now: number): string {
  const t = Date.parse(cachedAt);
  if (!Number.isFinite(t)) return "Date de mise à jour inconnue";
  const minutes = Math.max(0, Math.floor((now - t) / 60000));
  if (minutes < 1) return "Mis à jour à l’instant";
  if (minutes < 60) return `Mis à jour il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Mis à jour il y a ${hours} h`;
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Mis à jour le ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
