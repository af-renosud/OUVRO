export {
  NORMAL_WRITE_SCOPE as CAPTURE_SCOPE,
  ROOM_READ_SCOPE as ROOM_SCOPE,
} from "../../shared/normal-write-policy";

/** Server authorization requires an exact, non-duplicated scope set. */
export function sameScopes(actual: unknown, expected: string): boolean {
  if (typeof actual !== "string") return false;
  const values = actual.split(" ");
  return (
    new Set(values).size === values.length &&
    values.length === expected.split(" ").length &&
    expected.split(" ").every((scope) => values.includes(scope))
  );
}
