import { getApiUrl } from "@/lib/query-client";
import {
  parsePvItemsEnvelope,
  parsePvMediaLink,
  type PvItemsEnvelope,
} from "@shared/pv-items";

/**
 * - unavailable: retryable (503, 401, network, invalid response). Never an empty list.
 * - notFound: ARCHIDOC answered with a JSON 404 (unknown project or item).
 * - notDeployed: the upstream route does not exist yet (HTML "Cannot GET").
 */
export type PvItemsErrorKind = "unavailable" | "notFound" | "notDeployed";

export class PvItemsApiError extends Error {
  constructor(
    public readonly kind: PvItemsErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "PvItemsApiError";
  }
}

const MESSAGES: Record<PvItemsErrorKind, string> = {
  unavailable:
    "Réserves et défauts temporairement indisponibles. Réessayez dans quelques instants.",
  notFound: "Ce projet ou cet élément est introuvable dans ARCHIDOC.",
  notDeployed:
    "Cette fonctionnalité n’est pas encore disponible : ARCHIDOC ne l’a pas encore publiée.",
};

async function readPv(path: string): Promise<unknown> {
  let response: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    response = await fetch(new URL(path, getApiUrl()).toString(), {
      credentials: "include",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    throw new PvItemsApiError(
      "unavailable",
      "Connexion impossible. Vérifiez votre réseau et réessayez.",
    );
  } finally {
    clearTimeout(timeout);
  }
  const body = (response.headers.get("content-type") ?? "")
    .toLowerCase()
    .includes("json")
    ? await response.json().catch(() => null)
    : null;
  if (response.status === 404) {
    // Our proxy reports which kind of 404 ARCHIDOC returned. A non-JSON 404
    // means our own server route is missing (an older OUVRO server build).
    const code = (body as { error?: string } | null)?.error;
    const kind = code === "PV_ITEMS_NOT_FOUND" ? "notFound" : "notDeployed";
    throw new PvItemsApiError(kind, MESSAGES[kind]);
  }
  if (!response.ok || body === null)
    throw new PvItemsApiError("unavailable", MESSAGES.unavailable);
  return body;
}

/** Fetches every item (both types, including lifted); filtering is local. */
export async function fetchPvItems(
  projectId: string,
): Promise<PvItemsEnvelope> {
  const body = await readPv(
    `/api/pv-items/${encodeURIComponent(projectId)}?scope=all`,
  );
  const envelope = parsePvItemsEnvelope(body, projectId);
  if (!envelope)
    throw new PvItemsApiError(
      "unavailable",
      "Réponse ARCHIDOC inattendue pour les réserves et défauts.",
    );
  return envelope;
}

/** Fresh, short-lived link for one media file. Never store the result. */
export async function fetchPvMediaUrl(
  projectId: string,
  itemId: number,
  index: number,
): Promise<string> {
  const body = await readPv(
    `/api/pv-items/${encodeURIComponent(projectId)}/${itemId}/media/${index}`,
  );
  const link = parsePvMediaLink(body);
  if (!link)
    throw new PvItemsApiError("unavailable", "Lien du fichier invalide.");
  return link.url;
}
