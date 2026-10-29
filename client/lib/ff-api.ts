import { getApiUrl } from "@/lib/query-client";
import type { FFEnvelope, FFFileAccess } from "@/shared/ff";

export class FFApiError extends Error {
  constructor(
    public readonly kind:
      | "integration"
      | "missing"
      | "unsupported"
      | "network"
      | "server",
    message: string,
  ) {
    super(message);
    this.name = "FFApiError";
  }
}

async function readFF(path: string): Promise<unknown> {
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
    throw new FFApiError(
      "network",
      "Connexion impossible. Vérifiez votre réseau et réessayez.",
    );
  } finally {
    clearTimeout(timeout);
  }
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.status === 503
  ) {
    throw new FFApiError(
      "integration",
      "La connexion F&F est indisponible ou non configurée. La publication de l’intégration en production reste à confirmer.",
    );
  }
  if (response.status === 404) {
    throw new FFApiError(
      "missing",
      "Ce projet, cet article ou ce fichier n’est plus accessible. Si l’intégration n’est pas encore publiée, réessayez après sa mise à disposition.",
    );
  }
  if (response.status === 422) {
    throw new FFApiError(
      "unsupported",
      "Cette référence de fichier n’est pas prise en charge.",
    );
  }
  if (!response.ok)
    throw new FFApiError(
      "server",
      "Le service F&F n’a pas pu répondre. Réessayez dans quelques instants.",
    );
  if (!response.headers.get("content-type")?.toLowerCase().includes("json")) {
    throw new FFApiError(
      "integration",
      "L’intégration F&F n’est pas disponible : réponse inattendue du serveur.",
    );
  }
  try {
    return await response.json();
  } catch {
    throw new FFApiError(
      "integration",
      "L’intégration F&F a renvoyé une réponse illisible.",
    );
  }
}

const invalidPayload = () =>
  new FFApiError(
    "integration",
    "Le format reçu ne correspond pas à l’intégration F&F v1. Réessayez après sa publication.",
  );
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const nullableString = (value: unknown) =>
  value == null || typeof value === "string";
const nullableArray = (value: unknown, validate: (entry: unknown) => boolean) =>
  value == null || (Array.isArray(value) && value.every(validate));
const validCompany = (value: unknown) =>
  value == null || (isRecord(value) && nullableString(value.name));
const validFile = (value: unknown) =>
  isRecord(value) &&
  typeof value.id === "string" &&
  nullableString(value.name) &&
  typeof value.available === "boolean" &&
  (value.size == null || (typeof value.size === "number" && value.size >= 0)) &&
  [
    "main_image",
    "reference_image",
    "colour_image",
    "finish_image",
    "attachment",
  ].includes(String(value.kind));
const validProduct = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) &&
  [
    "title",
    "description",
    "manufacturerRef",
    "supplierRef",
    "dimensions",
    "colour",
    "productLink",
    "mediaLink",
  ].every((key) => nullableString(value[key])) &&
  validCompany(value.manufacturer) &&
  validCompany(value.supplier) &&
  nullableArray(value.files, validFile);
const validItem = (value: unknown) =>
  validProduct(value) &&
  typeof value.id === "number" &&
  ["FIXTURE", "COLOUR", "FINISH"].includes(String(value.itemCategory)) &&
  [
    "itemCode",
    "decisionStatus",
    "orderStatus",
    "dataSheetStatus",
    "updatedAt",
  ].every((key) => nullableString(value[key])) &&
  ["isDraft", "isVerified", "appliesToWholeProject"].every(
    (key) => value[key] == null || typeof value[key] === "boolean",
  ) &&
  (value.itemType == null ||
    (isRecord(value.itemType) &&
      nullableString(value.itemType.name) &&
      nullableString(value.itemType.code))) &&
  (value.specification == null || isRecord(value.specification)) &&
  nullableArray(value.roomRefs, (ref) => typeof ref === "string") &&
  nullableArray(
    value.rooms,
    (room) =>
      isRecord(room) &&
      typeof room.reference === "string" &&
      nullableString(room.label),
  ) &&
  nullableArray(
    value.options,
    (option) =>
      validProduct(option) &&
      typeof option.id === "number" &&
      nullableString(option.optionStatus) &&
      (option.sortOrder == null || typeof option.sortOrder === "number"),
  );

export async function fetchFF(projectId: string): Promise<FFEnvelope> {
  const data = await readFF(`/api/ff/${encodeURIComponent(projectId)}`);
  if (
    !isRecord(data) ||
    data.version !== 1 ||
    data.projectId !== projectId ||
    !Array.isArray(data.items) ||
    typeof data.total !== "number" ||
    data.total !== data.items.length ||
    data.pagination !== null ||
    !data.items.every(validItem)
  ) {
    throw invalidPayload();
  }
  return data as FFEnvelope;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function isRasterDataUrl(value: string): boolean {
  return /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i.test(
    value,
  );
}

/** Always resolve by IDs through OUVRO; never follow the upstream accessUrl. */
export async function fetchFFFile(
  projectId: string,
  itemId: number,
  fileId: string,
): Promise<FFFileAccess> {
  const data = await readFF(
    `/api/ff/${encodeURIComponent(projectId)}/items/${encodeURIComponent(String(itemId))}/files/${encodeURIComponent(fileId)}`,
  );
  if (
    !isRecord(data) ||
    data.id !== fileId ||
    typeof data.url !== "string" ||
    !["managed", "inline", "external"].includes(String(data.source))
  )
    throw invalidPayload();
  if (
    data.source === "inline" ? !isRasterDataUrl(data.url) : !isHttpUrl(data.url)
  ) {
    throw new FFApiError(
      "unsupported",
      "Le lien de ce fichier n’est pas sûr ou son format n’est pas pris en charge.",
    );
  }
  return data as FFFileAccess;
}
