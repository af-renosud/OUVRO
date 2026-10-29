/** Separate from pilot switches; publication never implicitly enables writes. */
export function normalWritesEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.ARCHIDOC_NORMAL_WRITES_ENABLED === "true";
}

/** Consent can be obtained before delivery; this never authorizes a write. */
export function normalConsentEnabled(env: NodeJS.ProcessEnv = process.env) {
  return (
    env.ARCHIDOC_NORMAL_CONSENT_ENABLED === "true" || normalWritesEnabled(env)
  );
}

/**
 * Read-only ARCHIDOC sign-in for the room list. It never authorizes a write,
 * never enables consent for writes and never engages the pilot boundary, so
 * key-based capture delivery is unaffected.
 */
export function roomSigninEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.ARCHIDOC_ROOM_SIGNIN_ENABLED === "true";
}

export const NORMAL_WRITE_ROUTES = new Set([
  "/uploads/request-url",
  "/snags/submit",
  "/archidoc/upload-url",
]);
