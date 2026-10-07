/** Scope shared by the established normal submission workflow. */
export const CAPTURE_SCOPE =
  "ouvro:rooms:read ouvro:projects:read ouvro:captures:write";
export const ROOM_SCOPE = "ouvro:rooms:read";

export function sameScopes(actual: unknown, expected: string): boolean {
  if (typeof actual !== "string") return false;
  const values = actual.split(" ");
  return (
    new Set(values).size === values.length &&
    values.length === expected.split(" ").length &&
    expected.split(" ").every((scope) => values.includes(scope))
  );
}

/** Opaque historical session evidence: retained, never dispatched or migrated. */
export type CaptureUpload = Record<string, unknown>;
