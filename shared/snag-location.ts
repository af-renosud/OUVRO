/** ARCHIDOC stores locations as text, not as room relationships. */
export function composeSnagLocation(
  location: unknown,
  roomSelection?: {
    projectId?: unknown;
    reference?: unknown;
    id?: unknown;
  } | null,
  projectId?: string,
): string | undefined {
  if (location !== undefined && typeof location !== "string") {
    throw new Error("location must be a string");
  }
  let result = location as string | undefined;
  if (roomSelection) {
    if (roomSelection.projectId !== projectId) {
      throw new Error("roomSelection belongs to a different project");
    }
    // Older queued selections with only an id cannot safely be interpreted.
    if (
      typeof roomSelection.reference !== "string" ||
      !roomSelection.reference.trim()
    ) {
      throw new Error("ROOM_REFERENCE_UNAVAILABLE");
    }
    const reference = roomSelection.reference;
    // Older captures may already have composed the exact reference into location.
    if (result !== reference && !result?.startsWith(`${reference} — `)) {
      result = result ? `${reference} — ${result}` : reference;
    }
  }
  if (result && result.length > 500) {
    throw new Error("location must not exceed 500 UTF-16 code units");
  }
  return result;
}
