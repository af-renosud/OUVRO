/**
 * "Modification de plan" contract shared by the OUVRO client queue and the
 * server route that forwards to ARCHIDOC `POST /api/ouvro/plan-changes`.
 */

export const PLAN_CHANGE_MAX_PHOTOS = 10;
export const PLAN_CHANGE_MAX_PHOTO_BYTES = 20 * 1024 * 1024;
export const PLAN_CHANGE_MAX_TITLE = 500;
export const PLAN_CHANGE_MAX_DESCRIPTION = 30_000;
export const PLAN_CHANGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/heic",
] as const;
export type PlanChangeMimeType = (typeof PLAN_CHANGE_MIME_TYPES)[number];

export type PlanChangePhoto = {
  objectPath: string;
  fileName?: string;
  mimeType: string;
};

export type PlanChangePayload = {
  localId: string;
  projectId: string;
  title?: string;
  description?: string;
  photos: PlanChangePhoto[];
  room?: string;
  capturedAt?: string;
  capturedBy?: string;
};

export type PlanChangeSubmitSuccess = {
  success: true;
  localId: string;
  id?: string;
  reference?: string;
  duplicate: boolean;
};

export type PlanChangeSubmitFailure = {
  success: false;
  localId: string;
  error: string;
  code?: string;
  /** For PHOTO_NOT_FOUND: the object paths ARCHIDOC could not find, when given. */
  missingObjectPaths?: string[];
};

/**
 * Normalizes picker-reported types. iOS reports HEIF stills as HEIC files;
 * anything else outside JPEG/PNG/HEIC is rejected (returns undefined).
 */
export function normalizePlanChangeMime(
  mimeType: string | null | undefined,
  fileName?: string | null,
): PlanChangeMimeType | undefined {
  const raw = (mimeType ?? "").toLowerCase().trim();
  if (raw === "image/jpeg" || raw === "image/jpg") return "image/jpeg";
  if (raw === "image/png") return "image/png";
  if (raw === "image/heic" || raw === "image/heif") return "image/heic";
  if (raw) return undefined;
  const ext = (fileName ?? "").toLowerCase().split(".").pop();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "heic" || ext === "heif") return "image/heic";
  return undefined;
}

export function planChangeExtension(mime: PlanChangeMimeType): string {
  return mime === "image/png" ? "png" : mime === "image/heic" ? "heic" : "jpg";
}

/** Returns a French user-facing message, or null when the photo is acceptable. */
export function validatePlanChangePhoto(
  mimeType: string | null | undefined,
  size: number | null | undefined,
): string | null {
  if (!normalizePlanChangeMime(mimeType))
    return "Seules les photos JPEG, PNG ou HEIC sont acceptées.";
  if (typeof size === "number" && size > PLAN_CHANGE_MAX_PHOTO_BYTES)
    return "Chaque photo doit faire 20 Mo maximum.";
  return null;
}

/** Validates the draft content. Returns a French message or null. */
export function validatePlanChangeContent(input: {
  title?: string;
  description?: string;
  photoCount: number;
}): string | null {
  const title = input.title?.trim() ?? "";
  const description = input.description?.trim() ?? "";
  if (!title && !description && input.photoCount === 0)
    return "Ajoutez au moins une photo, un titre ou une description.";
  if (input.photoCount > PLAN_CHANGE_MAX_PHOTOS)
    return `${PLAN_CHANGE_MAX_PHOTOS} photos maximum.`;
  if (title.length > PLAN_CHANGE_MAX_TITLE)
    return `Le titre doit faire ${PLAN_CHANGE_MAX_TITLE} caractères maximum.`;
  if (description.length > PLAN_CHANGE_MAX_DESCRIPTION)
    return `La description doit faire ${PLAN_CHANGE_MAX_DESCRIPTION} caractères maximum.`;
  return null;
}

/** The room is sent as plain text: the room name, falling back to its reference. */
export function planChangeRoomLabel(room: {
  name?: string;
  reference?: string;
}): string | undefined {
  return room.name?.trim() || room.reference?.trim() || undefined;
}
