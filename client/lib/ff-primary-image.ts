import type { FFFile, FFItem } from "../shared/ff";

/**
 * Only the article's own files can represent it (never an option or attachment).
 * Prefer usable references in semantic order, preserving source order for ties.
 * Keep an unavailable reference only when none is usable, for an honest state.
 * This selects metadata only; access URLs must still be freshly resolved by ID.
 */
export function ffPrimaryImage(
  item: Pick<FFItem, "files">,
): FFFile | undefined {
  const images = (item.files || []).filter(
    (file) => file.kind !== "attachment",
  );
  const preferred = (files: FFFile[]) =>
    files.find((file) => file.kind === "main_image") ||
    files.find((file) => file.kind === "reference_image") ||
    files[0];
  return (
    preferred(images.filter((file) => file.available)) || preferred(images)
  );
}
