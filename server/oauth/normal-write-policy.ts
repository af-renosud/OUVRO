/** Separate from pilot switches; publication never implicitly enables writes. */
export function normalWritesEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.ARCHIDOC_NORMAL_WRITES_ENABLED === "true";
}

/** Consent can be obtained before delivery; this never authorizes a write. */
export function normalConsentEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.ARCHIDOC_NORMAL_CONSENT_ENABLED === "true" || normalWritesEnabled(env);
}

export const NORMAL_WRITE_ROUTES = new Set([
  "/uploads/request-url",
  "/snags/submit",
  "/archidoc/upload-url",
]);
