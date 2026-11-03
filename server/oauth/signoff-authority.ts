import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { z } from "zod";
import { bearer, browserId, csrf, equal } from "./router";
import {
  configuration,
  OAuthError,
  Protocol,
  type Config,
  type Transport,
} from "./protocol";
import { PostgresSessionStore, type SessionStore } from "./store";
import { normalConsentEnabled, roomSigninEnabled } from "./normal-write-policy";
import { requirePilotProject } from "./pilot-policy";
import { oauthCallback } from "../../shared/archidoc-oauth-profile";
import {
  authorSchema,
  requestKey,
  signoffProjectId,
} from "../../shared/signoffs";

export const AUTHORITY_LABEL =
  "Utilisateur OUVRO — agissant avec l’autorité de l’architecte";
export type SignoffIdentity = {
  projectId: string;
  author: { id: string; name: string };
};
export type SignoffAuthorizer = (
  req: Request,
  projectId: string,
) => Promise<SignoffIdentity>;

/** Owner-approved operational authority from the existing connection, not a
 * new capture-scope consent or a claim of verified personal signature. */
export function createSignoffAuthorizer(
  options: {
    config?: () => Config | undefined;
    store?: SessionStore;
    transport?: Transport;
  } = {},
): SignoffAuthorizer {
  const stores = new Map<string, SessionStore>();
  return async (req, projectId) => {
    const token = bearer(req);
    const cookie = browserId(req);
    if (token && cookie) throw new OAuthError(400, "AMBIGUOUS_CREDENTIALS");
    if (!token && !cookie) throw new OAuthError(401, "SESSION_REQUIRED");
    const config = (options.config ?? configuration)();
    if (!config) throw new OAuthError(503, "AUTH_NOT_AVAILABLE");
    const pilotOnly =
      (config.profile ?? "production") === "production" &&
      !normalConsentEnabled() &&
      !roomSigninEnabled();
    if (pilotOnly) requirePilotProject(config.pilot, projectId);
    const protocol = new Protocol(config, options.transport);
    const identify = async (
      access: string,
      client: "ouvro-web" | "ouvro-expo-go",
      subject?: string,
    ) => {
      // Uses the same project-scoped introspection as the existing Rooms connection.
      const identity = await protocol.identity(
        access,
        projectId,
        client,
        pilotOnly && config.pilot?.enabled ? config.pilot.subject : subject,
      );
      if (subject && identity.subject !== subject)
        throw new OAuthError(401, "invalid_token");
      return {
        projectId,
        author: { id: identity.subject, name: AUTHORITY_LABEL },
      };
    };
    if (token) return identify(token, "ouvro-expo-go");
    const profile = config.profile ?? "production";
    const store =
      options.store ??
      stores.get(profile) ??
      new PostgresSessionStore(config.databaseUrl, config.key, profile);
    stores.set(profile, store);
    const [id, credential] = cookie!.split(".");
    return store.lock(id, async (locked) => {
      const session = await locked.load();
      if (
        !session ||
        session.profile !== profile ||
        session.expires <= Date.now() ||
        !equal(session.credential, credential)
      )
        throw new OAuthError(401, "SESSION_REQUIRED");
      // Also protect read requests: the native caller uses Bearer, web uses CSRF.
      csrf(req, session, new URL(oauthCallback(profile)).origin);
      const grant = Object.hasOwn(session.grants, projectId)
        ? session.grants[projectId]
        : undefined;
      if (!grant || grant.captureTestLocalId)
        throw new OAuthError(403, "PROJECT_FORBIDDEN");
      return identify(grant.access, "ouvro-web", grant.subject);
    });
  };
}

const frozenSchema = z
  .object({
    projectId: signoffProjectId,
    requestKey,
    author: authorSchema,
  })
  .strict();
export type AuthorityCodec = ReturnType<typeof createAuthorityCodec>;

/** Server-signed attribution survives restarts/profile changes. This is not an
 * access credential: every use still requires the current authorized subject. */
export function createAuthorityCodec(
  key: () => Buffer | undefined = () => configuration()?.key,
) {
  const sign = (body: string) => {
    const secret = key();
    if (!secret) throw new OAuthError(503, "AUTH_NOT_AVAILABLE");
    return createHmac("sha256", secret)
      .update("ouvro-signoff-authority-v1\0")
      .update(body)
      .digest();
  };
  return {
    freeze(identity: SignoffIdentity, requestKey: string) {
      const body = Buffer.from(
        JSON.stringify(frozenSchema.parse({ ...identity, requestKey })),
      ).toString("base64url");
      return `${body}.${sign(body).toString("base64url")}`;
    },
    read(token: string, identity: SignoffIdentity, key: string) {
      if (typeof token !== "string" || token.length > 4096)
        throw new OAuthError(400, "INVALID_SIGNOFF_AUTHORITY");
      const [body, encoded, extra] = token.split(".");
      if (!body || !encoded || extra !== undefined)
        throw new OAuthError(400, "INVALID_SIGNOFF_AUTHORITY");
      const signature = Buffer.from(encoded, "base64url");
      const expected = sign(body);
      if (
        signature.length !== expected.length ||
        !timingSafeEqual(signature, expected)
      )
        throw new OAuthError(403, "INVALID_SIGNOFF_AUTHORITY");
      const frozen = frozenSchema.parse(
        JSON.parse(Buffer.from(body, "base64url").toString()),
      );
      if (
        frozen.projectId !== identity.projectId ||
        frozen.requestKey !== key ||
        frozen.author.id !== identity.author.id
      )
        throw new OAuthError(403, "SIGNOFF_IDENTITY_CHANGED");
      return frozen.author;
    },
  };
}
