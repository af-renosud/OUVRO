/**
 * "Modification de plan" contract shared by the OUVRO client queue and the
 * server route that forwards to ARCHIDOC `POST /api/ouvro/plan-changes`.
 *
 * Captures carry up to 10 media items (photos and/or videos), sent to
 * ARCHIDOC as `media`. ARCHIDOC still accepts the older `photos` field, and
 * the OUVRO server still accepts it from older client builds.
 */

export const PLAN_CHANGE_MAX_MEDIA = 10;
export const PLAN_CHANGE_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const PLAN_CHANGE_MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const PLAN_CHANGE_MAX_TITLE = 500;
export const PLAN_CHANGE_MAX_DESCRIPTION = 30_000;
export const PLAN_CHANGE_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/heic",
] as const;
export const PLAN_CHANGE_VIDEO_MIME_TYPES = [
  "video/quicktime",
  "video/mp4",
] as const;
export type PlanChangeMimeType =
  | (typeof PLAN_CHANGE_IMAGE_MIME_TYPES)[number]
  | (typeof PLAN_CHANGE_VIDEO_MIME_TYPES)[number];

/** ARCHIDOC codes asking for a file to be uploaded again and resent. */
export const PLAN_CHANGE_MEDIA_NOT_FOUND_CODES = [
  "MEDIA_NOT_FOUND",
  "PHOTO_NOT_FOUND",
] as const;

export type PlanChangeMedia = {
  objectPath: string;
  fileName?: string;
  mimeType: string;
};

export type PlanChangePayload = {
  localId: string;
  projectId: string;
  title?: string;
  description?: string;
  media: PlanChangeMedia[];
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
  /** For MEDIA_NOT_FOUND: the object paths ARCHIDOC could not find, when given. */
  missingObjectPaths?: string[];
};

/**
 * Normalizes picker-reported types to the file's real Content-Type. iOS
 * reports HEIF stills as HEIC files. Returns undefined for anything outside
 * JPEG/PNG/HEIC images and QuickTime/MP4 videos.
 */
export function normalizePlanChangeMime(
  mimeType: string | null | undefined,
  fileName?: string | null,
): PlanChangeMimeType | undefined {
  const raw = (mimeType ?? "").toLowerCase().trim();
  if (raw === "image/jpeg" || raw === "image/jpg") return "image/jpeg";
  if (raw === "image/png") return "image/png";
  if (raw === "image/heic" || raw === "image/heif") return "image/heic";
  if (raw === "video/quicktime" || raw === "video/mov")
    return "video/quicktime";
  if (raw === "video/mp4" || raw === "video/x-m4v") return "video/mp4";
  if (raw && raw !== "video" && raw !== "image") return undefined;
  const ext = (fileName ?? "").toLowerCase().split(".").pop();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "heic" || ext === "heif") return "image/heic";
  if (ext === "mov") return "video/quicktime";
  if (ext === "mp4" || ext === "m4v") return "video/mp4";
  return undefined;
}

export function isPlanChangeVideo(mime: string | null | undefined): boolean {
  return (mime ?? "").toLowerCase().startsWith("video/");
}

export function planChangeExtension(mime: PlanChangeMimeType): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/heic":
      return "heic";
    case "video/quicktime":
      return "mov";
    case "video/mp4":
      return "mp4";
    default:
      return "jpg";
  }
}

export function planChangeMaxBytes(mime: string | null | undefined): number {
  return isPlanChangeVideo(mime)
    ? PLAN_CHANGE_MAX_VIDEO_BYTES
    : PLAN_CHANGE_MAX_IMAGE_BYTES;
}

/** Returns a French user-facing message, or null when the file is acceptable. */
export function validatePlanChangeMedia(
  mimeType: string | null | undefined,
  size: number | null | undefined,
): string | null {
  const mime = normalizePlanChangeMime(mimeType);
  if (!mime)
    return "Formats acceptés : photos JPEG, PNG ou HEIC, vidéos MOV ou MP4.";
  if (typeof size === "number" && size > planChangeMaxBytes(mime))
    return isPlanChangeVideo(mime)
      ? `Vidéo trop lourde (${Math.ceil(size / 1024 / 1024)} Mo) : 100 Mo maximum. Raccourcissez-la ou filmez une séquence plus courte.`
      : "Chaque photo doit faire 20 Mo maximum.";
  return null;
}

/** Validates the draft content. Returns a French message or null. */
export function validatePlanChangeContent(input: {
  title?: string;
  description?: string;
  mediaCount: number;
}): string | null {
  const title = input.title?.trim() ?? "";
  const description = input.description?.trim() ?? "";
  if (!title && !description && input.mediaCount === 0)
    return "Ajoutez au moins une photo ou vidéo, un titre ou une description.";
  if (input.mediaCount > PLAN_CHANGE_MAX_MEDIA)
    return `${PLAN_CHANGE_MAX_MEDIA} photos ou vidéos maximum.`;
  if (title.length > PLAN_CHANGE_MAX_TITLE)
    return `Le titre doit faire ${PLAN_CHANGE_MAX_TITLE} caractères maximum.`;
  if (description.length > PLAN_CHANGE_MAX_DESCRIPTION)
    return `La description doit faire ${PLAN_CHANGE_MAX_DESCRIPTION} caractères maximum.`;
  return null;
}

/** ARCHIDOC/storage rejects oversize files with a 400 mentioning "larger than". */
export function isPlanChangeTooLargeMessage(message: string | undefined) {
  return !!message && /larger than/i.test(message);
}

/** The room is sent as plain text: the room name, falling back to its reference. */
export function planChangeRoomLabel(room: {
  name?: string;
  reference?: string;
}): string | undefined {
  return room.name?.trim() || room.reference?.trim() || undefined;
}
