import type { Request } from "express";
import { bearer, browserId, csrf, equal } from "./router";
import {
  configuration,
  OAuthError,
  Protocol,
  project,
  type Config,
  type Transport,
} from "./protocol";
import { CAPTURE_SCOPE, sameScopes } from "./scope-policy";
import { PostgresSessionStore, type SessionStore } from "./store";
import { oauthCallback } from "../../shared/archidoc-oauth-profile";

type NormalWritePath =
  | "/api/uploads/request-url"
  | "/api/ouvro/snags"
  | "/api/field-observations/upload-url";

export interface AuthorizedNormalWrite {
  projectId: string;
  subject: string;
  forward(
    path: NormalWritePath,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
}
export type NormalWriteAuthorizer = (
  req: Request,
) => Promise<AuthorizedNormalWrite>;

/**
 * Default-off adapter for the retained routes. Production activation is separate.
 * Uses existing room authentication/session storage, not a second upload path.
 */
export function createNormalWriteAuthorizer(options: {
  ready: () => boolean;
  config?: () => Config | undefined;
  store?: SessionStore;
  transport?: Transport;
}): NormalWriteAuthorizer {
  const stores = new Map<string, SessionStore>();
  return async (req) => {
    if (!options.ready()) throw new OAuthError(503, "NORMAL_WRITES_NOT_READY");
    const config = (options.config ?? configuration)();
    if (!config) throw new OAuthError(503, "AUTH_NOT_AVAILABLE");
    const parsed = project.safeParse(req.body?.projectId);
    if (!parsed.success) throw new OAuthError(400, "INVALID_PROJECT");
    const projectId = parsed.data;
    const protocol = new Protocol(config, options.transport);
    const authorize = async (
      token: string,
      client: "ouvro-web" | "ouvro-expo-go",
      subject?: string,
    ): Promise<AuthorizedNormalWrite> => {
      const identity = await protocol.identity(
        token,
        projectId,
        client,
        subject,
        CAPTURE_SCOPE,
      );
      if (subject && identity.subject !== subject)
        throw new OAuthError(401, "invalid_token");
      return {
        projectId,
        subject: identity.subject,
        forward: async (path, payload) => {
          // Defense in depth: no arbitrary endpoint or substituted project.
          if (
            ![
              "/api/uploads/request-url",
              "/api/ouvro/snags",
              "/api/field-observations/upload-url",
            ].includes(path) ||
            payload.projectId !== projectId
          )
            throw new OAuthError(403, "PROJECT_FORBIDDEN");
          const body =
            path === "/api/ouvro/snags"
              ? { ...payload, capturedBy: identity.subject }
              : payload;
          // Protocol sends user Bearer + server-only X-OUVRO-API-Key, pinned
          // upstream, with redirects forbidden. Storage PUT is not involved.
          // ARCHIDOC must recheck write permission and attachment ownership.
          return protocol.request(
            path,
            undefined,
            token,
            undefined,
            undefined,
            body,
            req.header("x-ouvro-client-version"),
          );
        },
      };
    };
    const token = bearer(req);
    const cookie = browserId(req);
    if (token) {
      if (cookie) throw new OAuthError(400, "AMBIGUOUS_CREDENTIALS");
      return authorize(token, "ouvro-expo-go");
    }
    if (!cookie) throw new OAuthError(401, "SESSION_REQUIRED");
    const profile = config.profile ?? "production";
    const store =
      options.store ??
      stores.get(profile) ??
      new PostgresSessionStore(config.databaseUrl, config.key, profile);
    stores.set(profile, store);
    const [id, credential] = cookie.split(".");
    return store.lock(id, async (locked) => {
      const session = await locked.load();
      if (
        !session ||
        session.profile !== profile ||
        session.expires <= Date.now() ||
        !equal(session.credential, credential)
      )
        throw new OAuthError(401, "SESSION_REQUIRED");
      csrf(req, session, new URL(oauthCallback(profile)).origin);
      const grant = Object.hasOwn(session.grants, projectId)
        ? session.grants[projectId]
        : undefined;
      if (
        !grant ||
        grant.normalWriteConsent !== true ||
        !sameScopes(grant.scope, CAPTURE_SCOPE) ||
        grant.captureTestLocalId
      )
        throw new OAuthError(403, "WRITE_CONSENT_REQUIRED");
      // No automatic upgrade of room consent or refresh/replay of write grants.
      return authorize(grant.access, "ouvro-web", grant.subject);
    });
  };
}
