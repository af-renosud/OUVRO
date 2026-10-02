import { Router } from "express";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  oauthProfile,
  OUVRO_DEV_INTEGRATION_PROJECT,
  OUVRO_DEV_ROOMS_PATH,
  type OAuthProfile,
} from "../../shared/archidoc-oauth-profile";

/** An auth-only entry: never add the synthetic project to the capture picker. */
export function devRoomPageEnabled(env: NodeJS.ProcessEnv): boolean {
  return (
    oauthProfile(env.NODE_ENV, env.EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED) ===
      "development" &&
    oauthProfile(env.NODE_ENV, env.ARCHIDOC_OAUTH_DEV_ENABLED) === "development"
  );
}

export function oauthReturnPath(
  profile: OAuthProfile,
  projectId: string,
  env: NodeJS.ProcessEnv,
): string {
  return profile === "development" &&
    devRoomPageEnabled(env) &&
    projectId === OUVRO_DEV_INTEGRATION_PROJECT
    ? OUVRO_DEV_ROOMS_PATH
    : "/";
}

export function createDevRoomPageRouter(env: NodeJS.ProcessEnv = process.env) {
  const router = Router();
  router.get(OUVRO_DEV_ROOMS_PATH, (_req, res) => {
    if (!devRoomPageEnabled(env)) return res.sendStatus(404);
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res
      .type("html")
      .send(
        readFileSync(
          resolve(process.cwd(), "server/templates/archidoc-dev-rooms.html"),
          "utf8",
        ),
      );
  });
  return router;
}
