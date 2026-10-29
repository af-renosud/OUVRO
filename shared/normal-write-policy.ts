export const NORMAL_WRITE_SCOPE =
  "ouvro:rooms:read ouvro:projects:read ouvro:captures:write";
export const ROOM_READ_SCOPE = "ouvro:rooms:read";

export function hasNormalWriteScope(scope?: string): boolean {
  return (
    typeof scope === "string" &&
    [...new Set(scope.split(/\s+/).filter(Boolean))].sort().join(" ") ===
      NORMAL_WRITE_SCOPE.split(" ").sort().join(" ")
  );
}
