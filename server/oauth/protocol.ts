import { z } from "zod";
import { readPilotPolicy, type PilotPolicy } from "./pilot-policy";
import {
  CAPTURE_SCOPE,
  sameScopes,
  capturePilotEnabled,
  captureTestId,
} from "./capture-policy";
import { discover, type DiscoveryLogger } from "./discovery";
import type { CallbackLifecycle } from "./lifecycle";
import {
  ARCHIDOC_ISSUER,
  ARCHIDOC_AUDIENCE,
  ARCHIDOC_PRODUCTION_CALLBACK,
  oauthOrigin,
  oauthProfile,
  type OAuthProfile,
} from "../../shared/archidoc-oauth-profile";
export const ISSUER = ARCHIDOC_ISSUER;
export const AUDIENCE = ARCHIDOC_AUDIENCE;
export const SCOPE = "ouvro:rooms:read";
export const CALLBACK = ARCHIDOC_PRODUCTION_CALLBACK;
export const ORIGIN = new URL(CALLBACK).origin;
export const opaque = z
  .string()
  .min(1)
  .max(8192)
  .regex(/^[\x21-\x7e]+$/);
export const project = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v.trim() === v && !/[\x00-\x1f\x7f]/.test(v));
export class OAuthError extends Error {
  constructor(
    public status: number,
    public code: string,
    public retryAfter?: string,
  ) {
    super(code);
  }
}
export interface Config {
  secret: string;
  key: Buffer;
  databaseUrl: string;
  integrationKey: string;
  profile?: OAuthProfile;
  pilot?: PilotPolicy;
  captureEnabled?: boolean;
  captureDispatchEnabled?: boolean;
  captureTestLocalId?: string;
  normalCaptureEnabled?: boolean;
  singleCaptureLocalId?: string;
}
export function configuration(env = process.env): Config | undefined {
  if (env.ARCHIDOC_OAUTH_ENABLED !== "true") return;
  const {
    ARCHIDOC_OAUTH_CLIENT_SECRET: secret,
    ARCHIDOC_OAUTH_ENCRYPTION_KEY: encoded,
    DATABASE_URL: databaseUrl,
    OUVRO_API_KEY: integrationKey,
  } = env;
  if (
    !secret ||
    !encoded ||
    !databaseUrl ||
    !integrationKey ||
    secret === integrationKey
  )
    return;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return;
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) return;
  return {
    secret,
    key,
    databaseUrl,
    integrationKey,
    profile: oauthProfile(env.NODE_ENV, env.ARCHIDOC_OAUTH_DEV_ENABLED),
    pilot: readPilotPolicy(env),
    captureEnabled: capturePilotEnabled(env),
    captureTestLocalId: captureTestId(env.ARCHIDOC_CAPTURE_TEST_LOCAL_ID),
    singleCaptureLocalId: captureTestId(env.ARCHIDOC_PHOTO_SINGLE_LOCAL_ID),
    normalCaptureEnabled:
      capturePilotEnabled(env) && env.ARCHIDOC_NORMAL_PHOTO_ENABLED === "true",
    captureDispatchEnabled:
      capturePilotEnabled(env) &&
      env.ARCHIDOC_CAPTURE_DISPATCH_ENABLED === "true",
  };
}
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
const tokenSchema = z.object({
  access_token: opaque,
  refresh_token: opaque,
  token_type: z.literal("Bearer"),
  expires_in: z.number().int().positive().max(600),
  scope: z.string(),
});
export class Protocol {
  constructor(
    private config: Config,
    private transport: Transport = fetch,
    private discoveryLogger: DiscoveryLogger = (diagnostic) =>
      console.warn("oauth_discovery_failure", diagnostic),
  ) {}
  get origin() {
    return oauthOrigin(this.config.profile || "production");
  }
  private discovery?: Promise<void>;
  ensureDiscovery(): Promise<void> {
    return (this.discovery ??= (async () => {
      try {
        await discover(
          this.origin,
          this.config.profile || "production",
          this.transport,
          this.discoveryLogger,
        );
      } catch {
        throw new OAuthError(503, "OAUTH_DISCOVERY_INVALID");
      }
    })());
  }
  async request(
    path: string,
    form?: Record<string, string>,
    token?: string,
    diagnostic?: CallbackLifecycle,
    onResponse?: (status: number) => void,
    json?: Record<string, unknown>,
    clientVersion?: string,
  ) {
    let signal: AbortSignal | undefined;
    try {
      try {
        await this.ensureDiscovery();
      } catch (error) {
        diagnostic?.result("discovery_failure");
        throw error;
      }
      const url = `${this.origin}${path}`;
      const init: RequestInit = {
        method: form || json ? "POST" : "GET",
        redirect: "error",
        signal: (signal = AbortSignal.timeout(12000)),
        headers: form
          ? {
              "Content-Type": "application/x-www-form-urlencoded",
              Authorization: `Basic ${Buffer.from(`ouvro-web:${new URLSearchParams({ v: this.config.secret }).toString().slice(2)}`).toString("base64")}`,
            }
          : {
              Authorization: `Bearer ${token}`,
              "X-OUVRO-API-Key": this.config.integrationKey,
              ...(json ? { "Content-Type": "application/json" } : {}),
              ...(clientVersion ? { "X-OUVRO-Client-Version": clientVersion } : {}),
            },
        body: form
          ? new URLSearchParams(form).toString()
          : json
            ? JSON.stringify(json)
            : undefined,
      };
      diagnostic?.dispatched();
      const response = await this.transport(url, init);
      onResponse?.(response.status);
      diagnostic?.tokenResponse(response.status, response.ok);
      // Bounded streaming, including chunked replies.
      let text = "";
      const reader = response.body?.getReader();
      if (reader) {
        let size = 0;
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 2_000_000) {
            diagnostic?.invalidTokenResponse();
            await reader.cancel();
            throw new Error("oversize");
          }
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      }
      diagnostic?.at("token_validation");
      const data = text ? JSON.parse(text) : {};
      if (!response.ok) {
        const allowed = new Set([
          "invalid_grant",
          "invalid_token",
          "insufficient_scope",
          "PROJECT_FORBIDDEN",
          "PROJECT_NOT_FOUND",
          "INVALID_INTEGRATION_CREDENTIAL",
          "INTEGRATION_NOT_CONFIGURED",
          "INVALID_ROOM_REFERENCES",
          "ROOMS_READ_FAILED",
          "rate_limited",
          "temporarily_unavailable",
          "CAPTURE_PILOT_DISABLED",
          "IDEMPOTENCY_CONFLICT",
          "UPLOAD_EXPIRED",
          "PHOTO_NOT_UPLOADED",
          "PHOTO_CONTENT_MISMATCH",
          "INVALID_PHOTO",
          "ROOM_NOT_IN_PROJECT",
          "invalid_request",
          "INVALID_REQUEST",
        ]);
        const code = allowed.has(data.error)
          ? data.error
          : "AUTH_UPSTREAM_FAILURE";
        const retry = response.headers.get("retry-after");
        throw new OAuthError(
          response.status >= 400 && response.status <= 599
            ? response.status
            : 503,
          code,
          retry && /^\d{1,6}$/.test(retry) ? retry : undefined,
        );
      }
      return data;
    } catch (error) {
      diagnostic?.tokenFailure(error, signal);
      if (error instanceof OAuthError) throw error;
      throw new OAuthError(503, "AUTH_UPSTREAM_FAILURE");
    }
  }
  async tokens(
    form: Record<string, string>,
    diagnostic?: CallbackLifecycle,
    onResponse?: (status: number) => void,
    expectedScope = SCOPE,
  ) {
    if (form.grant_type === "authorization_code") {
      diagnostic?.at("token_preparation");
      const verifier = form.code_verifier;
      const unavailable =
        verifier === undefined || verifier === null || verifier === "";
      diagnostic?.verifier(unavailable);
      // Stored values can be malformed at runtime. Block before discovery or
      // request serialization; never synthesize, coerce, or normalize PKCE.
      if (typeof verifier !== "string" || verifier.length === 0) {
        diagnostic?.result(
          unavailable ? "pkce_verifier_unavailable" : "pkce_verifier_invalid",
        );
        throw new OAuthError(
          400,
          unavailable ? "PKCE_VERIFIER_UNAVAILABLE" : "PKCE_VERIFIER_INVALID",
        );
      }
    }
    const result = tokenSchema.safeParse(
      await this.request(
        "/oauth/token",
        form,
        undefined,
        diagnostic,
        onResponse,
      ),
    );
    if (!result.success || !sameScopes(result.data.scope, expectedScope)) {
      diagnostic?.invalidTokenResponse();
      throw new OAuthError(503, "AUTH_UPSTREAM_FAILURE");
    }
    return result.data;
  }
  async identity(
    token: string,
    projectId: string,
    client: "ouvro-web" | "ouvro-expo-go",
    subject?: string,
    requiredScope = SCOPE,
  ) {
    const data = await this.request("/oauth/introspect", {
      token,
      token_type_hint: "access_token",
    });
    if (
      data.active !== true ||
      data.client_id !== client ||
      data.aud !== AUDIENCE ||
      typeof data.sub !== "string" ||
      !data.sub ||
      data.sub.length > 200 ||
      (subject !== undefined && data.sub !== subject) ||
      !Number.isSafeInteger(data.exp) ||
      data.exp <= Math.floor(Date.now() / 1000) ||
      !Number.isSafeInteger(data.iat) ||
      data.iat > Math.floor(Date.now() / 1000) ||
      !Array.isArray(data.project_ids) ||
      data.project_ids.length !== 1 ||
      data.project_ids[0] !== projectId
    ) {
      throw new OAuthError(401, "invalid_token");
    }
    if (
      !sameScopes(data.scope, requiredScope) &&
      !(requiredScope === SCOPE && sameScopes(data.scope, CAPTURE_SCOPE))
    )
      throw new OAuthError(403, "insufficient_scope");
    return { subject: data.sub as string, expiresAt: data.exp * 1000,
      scope: data.scope as string };
  }
  revoke(
    token: string,
    hint: "refresh_token" | "access_token" = "refresh_token",
  ) {
    return this.request("/oauth/revoke", { token, token_type_hint: hint });
  }
  /** A revocation ACK is not evidence that the previously usable access died. */
  async accessTokenInactive(token: string): Promise<boolean> {
    const result = await this.request("/oauth/introspect", {
      token,
      token_type_hint: "access_token",
    });
    return result.active === false;
  }
}
