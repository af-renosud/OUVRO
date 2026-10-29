import type { Request } from "express";
import { createNormalWriteAuthorizer } from "./normal-write-auth";
import { normalWritesEnabled } from "./normal-write-policy";

export const authorizeNormalWrite = createNormalWriteAuthorizer({
  ready: normalWritesEnabled,
});

// Never let delegated credentials fall through to the old integration-only path,
// including while the rollout is disabled. Shared legacy callers stay unchanged.
export function requiresNormalWrite(req: Request) {
  return (
    normalWritesEnabled() ||
    req.headers.authorization !== undefined ||
    req.headers["x-csrf-token"] !== undefined
  );
}
