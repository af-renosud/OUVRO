import type { RequestHandler } from "express";

/**
 * Raw deployment switch, deliberately independent of OAuth configuration and
 * of the validated pilot policy: an incomplete rollout must not fall through
 * to the legacy integration-key routes.
 */
export function pilotBoundaryEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    env.NODE_ENV === "production" &&
    (env.ARCHIDOC_NORMAL_WRITES_ENABLED === "true" ||
      env.ARCHIDOC_NORMAL_CONSENT_ENABLED === "true" ||
      env.ARCHIDOC_OAUTH_PILOT_ENABLED === "true" ||
      env.ARCHIDOC_CAPTURE_PILOT_ENABLED === "true" ||
      env.ARCHIDOC_CAPTURE_DISPATCH_ENABLED === "true")
  );
}

/** Mount at /api after health and the OAuth router, before every legacy router. */
export const pilotLegacyBoundary: RequestHandler = (_req, res, next) => {
  if (!pilotBoundaryEnabled()) return next();
  res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
  return res.status(403).json({ error: "OUVRO_WORKFLOW_NOT_ENABLED" });
};
