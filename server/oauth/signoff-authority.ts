import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { z } from "zod";
import { OAuthError } from "./protocol";
import {
  authorSchema,
  requestKey,
  signoffProjectId,
} from "../../shared/signoffs";

export const AUTHORITY_LABEL =
  "Utilisateur OUVRO — agissant avec l’autorité de l’architecte";
// Application attribution, deliberately NOT an ARCHIDOC user or device identity.
export const COMPANY_AUTHORITY_ID = "ouvro-company-authority";
export type SignoffIdentity = {
  projectId: string;
  author: { id: string; name: string };
};
export type SignoffAuthorizer = (
  req: Request,
  projectId: string,
) => Promise<SignoffIdentity>;

/** Private-company app policy explicitly requested by the owner:
 * no individual login, architect identity, per-user grant or consent.
 * ARCHIDOC validates the server-held integration Bearer and live project.
 * This matches the existing integration-key-backed company app routes.
 */
export function createSignoffAuthorizer(
  options: {
    integrationAvailable?: () => boolean;
  } = {},
): SignoffAuthorizer {
  return async (_req, projectId) => {
    if (
      !(options.integrationAvailable ?? (() => !!process.env.OUVRO_API_KEY))()
    )
      throw new OAuthError(503, "INTEGRATION_KEY_MISSING");
    return {
      projectId: signoffProjectId.parse(projectId),
      author: { id: COMPANY_AUTHORITY_ID, name: AUTHORITY_LABEL },
    };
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

/** Reuse the existing signing material, without requiring OAuth configuration,
 * a session, client secret, database, or token introspection.
 * Keeping the key and signature format preserves previously frozen drafts.
 */
function signingKey(): Buffer | undefined {
  const encoded = process.env.ARCHIDOC_OAUTH_ENCRYPTION_KEY;
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return;
  const key = Buffer.from(encoded, "base64");
  return key.length === 32 ? key : undefined;
}

/** Signed attribution is immutable audit data, not an individual access gate. */
export function createAuthorityCodec(
  key: () => Buffer | undefined = signingKey,
) {
  const sign = (body: string) => {
    const secret = key();
    if (!secret) throw new OAuthError(503, "SIGNOFF_SIGNING_UNAVAILABLE");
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
      if (frozen.projectId !== identity.projectId || frozen.requestKey !== key)
        throw new OAuthError(403, "SIGNOFF_SUBMISSION_MISMATCH");
      // Preserve original server-signed authors on older drafts. Do not replace
      // their attribution or require that individual to log back in.
      return frozen.author;
    },
  };
}
