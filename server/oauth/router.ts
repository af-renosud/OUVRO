import { Router, type Request, type Response } from "express";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { parseProjectRooms } from "../../shared/project-rooms";
import {
  PostgresSessionStore,
  type SessionStore,
  type LockedStore,
  type Session,
} from "./store";
import {
  Protocol,
  configuration,
  ISSUER,
  AUDIENCE,
  SCOPE,
  OAuthError,
  opaque,
  project,
  type Config,
  type Transport,
} from "./protocol";
import {
  oauthCallback,
  type OAuthProfile,
} from "../../shared/archidoc-oauth-profile";
import { oauthReturnPath } from "./dev-room-page";
import { requirePilotProject } from "./pilot-policy";
import { callbackLifecycle, type LifecycleLogger } from "./lifecycle";
import { readPilotRooms, type RoomLogger } from "./room-recovery";
import { CAPTURE_SCOPE } from "./scope-policy";
import { rejectRetiredCapture } from "./retired-capture";
import {
  normalWritesEnabled,
  normalConsentEnabled,
  roomSigninEnabled,
} from "./normal-write-policy";
import { hasNormalWriteScope } from "../../shared/normal-write-policy";

const COOKIE = "__Host-ouvro";
const random = () => randomBytes(32).toString("base64url");
export const equal = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 30 * 86400_000,
};
const querySchema = z.object({ projectId: project }).strict();
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OAuthError(400, "invalid_request");
  return parsed.data;
}
export function browserId(req: Request): string | undefined {
  const cookies = (req.headers.cookie || "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(`${COOKIE}=`));
  if (cookies.length > 1) throw new OAuthError(400, "invalid_request");
  const id = cookies[0]?.slice(COOKIE.length + 1);
  if (id && !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(id))
    throw new OAuthError(400, "invalid_request");
  return id;
}
export function bearer(req: Request): string | undefined {
  if (
    req.rawHeaders.filter(
      (v, i) => i % 2 === 0 && v.toLowerCase() === "authorization",
    ).length > 1
  )
    throw new OAuthError(400, "invalid_request");
  const auth = req.headers.authorization;
  if (auth === undefined) return;
  if (!/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(auth) || auth.length > 8200)
    throw new OAuthError(401, "invalid_token");
  return auth.slice(7);
}
export function csrf(
  req: Request,
  session: Session,
  origin: string,
  logout = false,
) {
  if (
    req.headers.origin !== origin ||
    typeof req.headers["x-csrf-token"] !== "string" ||
    ![session.csrf, ...(logout ? session.logoutCsrf || [] : [])].some((token) =>
      equal(req.headers["x-csrf-token"] as string, token),
    )
  )
    throw new OAuthError(403, "CSRF_INVALID");
}
export function createOAuthRouter(
  options: {
    config?: () => Config | undefined;
    store?: SessionStore;
    transport?: Transport;
    lifecycleLogger?: LifecycleLogger;
    roomLogger?: RoomLogger;
  } = {},
) {
  const router = Router();
  // Best-effort per-process abuse bound, not identity authorization. No identity
  // is known until ARCHIDOC exchanges and introspects the authorization code.
  const starts = new Map<string, { count: number; until: number }>();
  const persistent = new Map<OAuthProfile, SessionStore>();
  const run =
    (kind: "status" | "start" | "callback" | "logout" | "rooms" | "pilot") =>
    async (req: Request, res: Response) => {
      const diagnostic =
        kind === "callback"
          ? callbackLifecycle(req, res, options.lifecycleLogger)
          : undefined;
      diagnostic?.at("request_validation");
      res.set({
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer",
      });
      // Present on connected and disconnected responses; no implicit consent.
      res.set(
        "X-Ouvro-Normal-Writes",
        normalWritesEnabled() ? "true" : "false",
      );
      res.set(
        "X-Ouvro-Normal-Consent",
        normalConsentEnabled() ? "true" : "false",
      );
      let validatedCallback = false;
      let safeOrigin = new URL(oauthCallback("production")).origin;
      let safeReturnPath = "/";
      try {
        const config = (options.config || configuration)();
        if (!config) {
          if (kind === "status" || kind === "pilot")
            return res.json({ enabled: false, connected: false });
          throw new OAuthError(
            503,
            kind === "rooms" ? "ROOM_AUTH_UNAVAILABLE" : "AUTH_NOT_AVAILABLE",
          );
        }
        const protocol = new Protocol(config, options.transport);
        const profile: OAuthProfile = config.profile || "production";
        const production = profile === "production";
        const pilot = config.pilot;
        // Normal consent uses ARCHIDOC's token-derived identity/project access.
        // Historical pilot configuration must not restrict normal connections.
        // Room-only sign-in lifts the pilot allowlist for room reads; write
        // routes stay gated by normalConsentEnabled/normalWritesEnabled.
        const pilotOnly =
          production && !normalConsentEnabled() && !roomSigninEnabled();
        const enabled = !pilotOnly || pilot?.enabled === true;
        if (
          kind === "start" &&
          req.path === "/auth/archidoc/normal/start" &&
          !normalConsentEnabled()
        )
          throw new OAuthError(503, "NORMAL_CONSENT_NOT_READY");
        if (kind === "pilot" && !production)
          throw new OAuthError(404, "PILOT_NOT_AVAILABLE");
        const origin = new URL(oauthCallback(profile)).origin;
        safeOrigin = origin;
        const callbackUrl = oauthCallback(profile);
        if (kind === "callback" && req.path !== "/auth/archidoc/callback")
          throw new OAuthError(400, "invalid_request");
        if (
          Buffer.byteLength(req.originalUrl) > 12000 ||
          (Buffer.isBuffer(req.rawBody) && req.rawBody.length > 4096)
        )
          throw new OAuthError(400, "invalid_request");
        // No unknown or duplicate query parameters, including bearer credentials.
        const allowed =
          kind === "callback"
            ? ["code", "state", "error", "iss"]
            : kind === "status" || kind === "rooms"
              ? ["projectId"]
              : [];
        const params = new URL(req.originalUrl, origin).searchParams;
        for (const key of params.keys())
          if (!allowed.includes(key) || params.getAll(key).length !== 1)
            throw new OAuthError(400, "invalid_request");
        const native = bearer(req);
        if (
          native &&
          production &&
          ((pilotOnly && !pilot?.enabled) ||
            !["status", "rooms"].includes(kind) ||
            typeof req.query.projectId !== "string")
        )
          throw new OAuthError(403, "PILOT_WEB_ONLY");
        if (
          native &&
          (kind === "start" || kind === "logout" || kind === "callback")
        )
          throw new OAuthError(400, "NATIVE_DIRECT_AUTH_REQUIRED");
        const invalidatePolicy = async (
          session: Session,
          locked: LockedStore,
        ) => {
          if (
            pilotOnly &&
            (!pilot?.enabled || session.policyFingerprint !== pilot.fingerprint)
          ) {
            const obsolete = pilot?.enabled
              ? Object.values(session.grants)
              : [];
            // Disabled sessions are unusable at every read/start gate, but retain
            // credentials solely for explicit owner logout/revocation.
            if (pilot?.enabled) session.grants = {};
            delete session.pending;
            delete session.policyFingerprint;
            await locked.save(session);
            // Local invalidation is durable first. Cleanup must never re-enable a
            // stale policy session or prevent it from being invalidated offline.
            for (const grant of obsolete) {
              try {
                await protocol.revoke(grant.refresh);
              } catch {
                /* best effort */
              }
              try {
                await protocol.revoke(grant.access, "access_token");
              } catch {
                /* best effort */
              }
            }
            return true;
          }
          return false;
        };
        const verifiedIdentity = async (
          token: string,
          projectId: string,
          client: "ouvro-web" | "ouvro-expo-go",
          subject?: string,
        ) => {
          if (pilotOnly) requirePilotProject(pilot, projectId);
          return protocol.identity(
            token,
            projectId,
            client,
            pilotOnly && pilot?.enabled ? pilot.subject : subject,
          );
        };
        const verifyIssued = async (
          tokens: { access_token: string; refresh_token: string },
          projectId: string,
          subject?: string,
          scope = SCOPE,
        ) => {
          try {
            if (pilotOnly) requirePilotProject(pilot, projectId);
            return await protocol.identity(
              tokens.access_token,
              projectId,
              "ouvro-web",
              pilotOnly && pilot?.enabled ? pilot.subject : subject,
              scope,
            );
          } catch (error) {
            // Newly issued credentials must not survive a rejected identity. Never
            // persist them; revocation failure does not mask the original denial.
            for (const [token, hint] of [
              [tokens.refresh_token, "refresh_token"],
              [tokens.access_token, "access_token"],
            ] as const) {
              try {
                await protocol.revoke(token, hint);
              } catch {
                /* best effort */
              }
            }
            throw error;
          }
        };
        if (kind === "status" || kind === "rooms" || kind === "pilot") {
          // Session-only bootstrap permits logout even when every grant has expired
          // or introspection is unavailable. It makes no project authorization claim.
          const bootstrap =
            kind === "status" && !native && req.query.projectId === undefined;
          const projectId =
            kind === "pilot"
              ? pilot?.enabled
                ? pilot.projectId
                : ""
              : bootstrap
                ? ""
                : parse(querySchema, req.query).projectId;
          if (pilotOnly && !bootstrap && kind !== "pilot")
            requirePilotProject(pilot, projectId);
          const respond = async (
            token: string,
            client: "ouvro-web" | "ouvro-expo-go",
            subject?: string,
            session?: Session,
            recover?: (onResponse: (status: number) => void) => Promise<string>,
          ) => {
            const identity = await verifiedIdentity(
              token,
              projectId,
              client,
              subject,
            );
            if (kind === "status" || kind === "pilot")
              return res.json({
                enabled: true,
                connected: true,
                normalWritesEnabled: normalWritesEnabled(),
                normalConsentEnabled: normalConsentEnabled(),
                writeConnected:
                  hasNormalWriteScope(identity.scope) &&
                  (!session ||
                    (session.grants[projectId]?.normalWriteConsent === true &&
                      !session.grants[projectId]?.captureTestLocalId)),
                projectId,
                ...(kind === "pilot" ? {} : identity),
                ...(session ? { csrfToken: session.csrf } : {}),
              });
            const read = async (onResponse?: (status: number) => void) => {
              const body = await protocol.request(
                `/api/ouvro/projects/${encodeURIComponent(projectId)}/rooms`,
                undefined,
                token,
                undefined,
                onResponse,
              );
              try {
                return parseProjectRooms(body, projectId);
              } catch {
                throw new OAuthError(502, "INVALID_ROOM_REFERENCES");
              }
            };
            const rooms = production
              ? await readPilotRooms({
                  read,
                  recover: recover
                    ? async (onResponse) => {
                        token = await recover(onResponse);
                      }
                    : undefined,
                  logger: options.roomLogger,
                })
              : await read();
            return res.json({ projectId, rooms });
          };
          if (native) return await respond(native, "ouvro-expo-go");
          const cookie = browserId(req);
          if (!cookie && !enabled)
            return res.json({ enabled: false, connected: false });
          const id = cookie?.split(".")[0] || random();
          const store =
            options.store ||
            persistent.get(profile) ||
            new PostgresSessionStore(config.databaseUrl, config.key, profile);
          if (!options.store) persistent.set(profile, store);
          return await store.lock(id, async (locked) => {
            let session = await locked.load();
            if (session && session.profile !== profile)
              throw new OAuthError(401, "SESSION_REQUIRED");
            if (
              session &&
              !equal(cookie?.split(".")[1] || "", session.credential)
            )
              throw new OAuthError(401, "SESSION_REQUIRED");
            if (!session) {
              if (kind === "rooms")
                throw new OAuthError(401, "SESSION_REQUIRED");
              if (!enabled)
                return res.json({ enabled: false, connected: false });
              session = {
                profile,
                ...(pilotOnly && pilot?.enabled
                  ? { policyFingerprint: pilot.fingerprint }
                  : {}),
                credential: random(),
                csrf: random(),
                expires: Date.now() + 30 * 86400_000,
                grants: {},
              };
              // Never adopt an attacker-supplied unknown session identifier.
              const fresh = random();
              await locked.rotate(fresh, session);
              res.cookie(
                COOKIE,
                `${fresh}.${session.credential}`,
                cookieOptions,
              );
            }
            const invalidated = await invalidatePolicy(session, locked);
            if (bootstrap || !enabled)
              return res.json({
                enabled,
                connected: false,
                csrfToken: session.csrf,
              });
            if (invalidated && kind === "rooms")
              throw new OAuthError(401, "SESSION_REQUIRED");
            const grant = Object.hasOwn(session.grants, projectId)
              ? session.grants[projectId]
              : undefined;
            if (!grant) {
              if (kind === "rooms")
                throw new OAuthError(401, "SESSION_REQUIRED");
              return res.json({
                enabled: true,
                connected: false,
                ...(kind === "pilot" ? {} : { projectId }),
                csrfToken: session.csrf,
              });
            }
            const refresh = async (onResponse?: (status: number) => void) => {
              // Persist a tombstone BEFORE sending a rotating refresh. Crashes and
              // uncertain replies cannot retry the spent credential.
              delete session!.grants[projectId];
              await locked.save(session!);
              const tokens = await protocol.tokens(
                {
                  grant_type: "refresh_token",
                  refresh_token: grant.refresh,
                },
                undefined,
                onResponse,
                grant.scope || SCOPE,
              );
              const identity = await verifyIssued(
                tokens,
                projectId,
                grant.subject,
                grant.scope || SCOPE,
              );
              Object.assign(grant, {
                access: tokens.access_token,
                refresh: tokens.refresh_token,
                expires: Math.min(
                  identity.expiresAt,
                  Date.now() + tokens.expires_in * 1000,
                ),
              });
              Object.defineProperty(session!.grants, projectId, {
                value: grant,
                enumerable: true,
                configurable: true,
                writable: true,
              });
              await locked.save(session!);
            };
            let refreshed = false;
            try {
              if (production) {
                // Pilot status/introspection never refreshes. Only a room response
                // can spend the single durable recovery allowance for this grant.
                return await respond(
                  grant.access,
                  "ouvro-web",
                  grant.subject,
                  session,
                  kind === "rooms" && !grant.pilotRoomRecoveryUsed
                    ? async (onResponse) => {
                        grant.pilotRoomRecoveryUsed = true;
                        // refresh persists removal before transport, then saves
                        // this same grant (including its spent allowance).
                        await refresh(onResponse);
                        return grant.access;
                      }
                    : undefined,
                );
              }
              if (grant.expires <= Date.now() + 5000) {
                await refresh();
                refreshed = true;
              }
              try {
                return await respond(
                  grant.access,
                  "ouvro-web",
                  grant.subject,
                  session,
                );
              } catch (error) {
                if (
                  !(error instanceof OAuthError) ||
                  error.code !== "invalid_token" ||
                  refreshed
                )
                  throw error;
                await refresh();
                return await respond(
                  grant.access,
                  "ouvro-web",
                  grant.subject,
                  session,
                );
              }
            } catch (error) {
              if (
                error instanceof OAuthError &&
                [401, 403, 404].includes(error.status) &&
                ![
                  "INVALID_INTEGRATION_CREDENTIAL",
                  "INTEGRATION_NOT_CONFIGURED",
                ].includes(error.code)
              ) {
                delete session.grants[projectId];
                await locked.save(session);
              }
              throw error;
            }
          });
        }
        diagnostic?.at("session_lookup");
        const cookie = browserId(req);
        if (!cookie) throw new OAuthError(401, "SESSION_REQUIRED");
        const [id, credential] = cookie.split(".");
        const store =
          options.store ||
          persistent.get(profile) ||
          new PostgresSessionStore(config.databaseUrl, config.key, profile);
        if (!options.store) persistent.set(profile, store);
        return await store.lock(id, async (locked: LockedStore) => {
          const session = await locked.load();
          if (!session || session.profile !== profile)
            throw new OAuthError(401, "SESSION_REQUIRED");
          // A prior cookie may only finish an already initiated logout, using its
          // matching session CSRF. It can never read grants or initiate authorization.
          if (kind !== "logout" && !equal(credential, session.credential))
            throw new OAuthError(401, "SESSION_REQUIRED");
          if (kind !== "callback") {
            csrf(req, session, origin, kind === "logout");
            if (!req.is("application/json"))
              throw new OAuthError(400, "invalid_request");
            // Body supports only a single projectId or empty object. Reject duplicate
            // JSON member names, including escaped names, rather than last-wins.
            if (Buffer.isBuffer(req.rawBody)) {
              const names = [
                ...req.rawBody.toString().matchAll(/("(?:\\.|[^"\\])*")\s*:/g),
              ].map((m) => JSON.parse(m[1]));
              if (new Set(names).size !== names.length)
                throw new OAuthError(400, "invalid_request");
            }
          }
          if (kind === "start") {
            const input = pilotOnly
              ? parse(
                  z.object({ projectId: project.optional() }).strict(),
                  req.body,
                )
              : parse(querySchema, req.body);
            const projectId =
              input.projectId ?? (pilot?.enabled ? pilot.projectId : "");
            if (pilotOnly) requirePilotProject(pilot, projectId);
            await invalidatePolicy(session, locked);
            if (production) {
              const now = Date.now();
              for (const [key, value] of starts)
                if (value.until <= now) starts.delete(key);
              const key = req.ip || req.socket.remoteAddress || "unknown";
              const entry = starts.get(key) || {
                count: 0,
                until: now + 60_000,
              };
              if (
                entry.count >= 5 ||
                (!starts.has(key) && starts.size >= 10000)
              )
                throw new OAuthError(429, "rate_limited", "60");
              entry.count++;
              starts.set(key, entry);
              if (pilotOnly && pilot?.enabled)
                session.policyFingerprint = pilot.fingerprint;
            }
            await protocol.ensureDiscovery();
            if (
              Object.keys(session.grants).length >= 50 &&
              !Object.hasOwn(session.grants, projectId)
            )
              throw new OAuthError(429, "rate_limited", "60");
            const state = random(),
              verifier = random();
            const normalConsent = req.path === "/auth/archidoc/normal/start";
            const requestedScope = normalConsent ? CAPTURE_SCOPE : SCOPE;
            session.pending = {
              state,
              verifier,
              project: projectId,
              expires: Date.now() + 600_000,
              scope: requestedScope,
              ...(normalConsent ? { normalWrite: true } : {}),
            };
            await locked.save(session);
            const url = new URL("/oauth/authorize", protocol.origin);
            url.search = new URLSearchParams({
              response_type: "code",
              client_id: "ouvro-web",
              redirect_uri: callbackUrl,
              scope: requestedScope,
              resource: AUDIENCE,
              project_id: projectId,
              state,
              code_challenge: createHash("sha256")
                .update(verifier)
                .digest("base64url"),
              code_challenge_method: "S256",
            }).toString();
            return res.json({ authorizationUrl: url.toString() });
          }
          // Logout deliberately precedes policy checks: disabling the pilot must
          // never prevent the browser owner from destroying its local session.
          if (kind === "logout") {
            parse(z.object({}).strict(), req.body);
            const grants = Object.values(session.grants);
            // Immediate durable local invalidation also cancels pending logins.
            await locked.remove();
            res.clearCookie(COOKIE, {
              httpOnly: true,
              secure: true,
              sameSite: "lax",
              path: "/",
            });
            let confirmed = true;
            for (const grant of grants) {
              let acknowledged = true;
              try {
                await protocol.revoke(grant.refresh);
              } catch {
                acknowledged = false;
              }
              if (production) {
                // Refresh-family revocation may not invalidate existing access.
                // Attempt both, then require authenticated inactive introspection.
                try {
                  await protocol.revoke(grant.access, "access_token");
                } catch {
                  acknowledged = false;
                }
                try {
                  if (!(await protocol.accessTokenInactive(grant.access)))
                    confirmed = false;
                } catch {
                  confirmed = false;
                }
              }
              if (!acknowledged) confirmed = false;
            }
            return res.json({ revocationConfirmed: confirmed });
          }
          diagnostic?.at("policy_validation");
          if (await invalidatePolicy(session, locked))
            throw new OAuthError(403, "PILOT_SESSION_INVALID");
          // RFC 9207 issuer identifies the authorization server, not its dev transport.
          // Optional for compatibility with the agreed original callback contract.
          diagnostic?.at("state_validation");
          const callback = parse(
            z
              .object({
                iss: z.literal(ISSUER).optional(),
                state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
                code: opaque.optional(),
                error: z
                  .enum([
                    "access_denied",
                    "invalid_request",
                    "invalid_scope",
                    "invalid_target",
                    "unsupported_response_type",
                    "temporarily_unavailable",
                  ])
                  .optional(),
              })
              .strict(),
            req.query,
          );
          const pending = session.pending;
          let stateExpired = false;
          if (
            !pending ||
            (stateExpired = pending.expires <= Date.now()) ||
            !equal(pending.state, callback.state) ||
            Boolean(callback.code) === Boolean(callback.error)
          ) {
            // No tombstone exists to distinguish never-pending from already consumed.
            diagnostic?.result(
              !pending
                ? "pending_state_unavailable"
                : stateExpired
                  ? "state_expired"
                  : "state_rejected",
              "rejected",
            );
            throw new OAuthError(400, "INVALID_STATE");
          }
          validatedCallback = true;
          const returnPath = pending.normalWrite
            ? "/"
            : production
              ? "/archidoc-pilot"
              : oauthReturnPath(profile, pending.project, process.env);
          safeReturnPath = returnPath;
          delete session.pending;
          diagnostic?.at("state_consumption");
          await locked.save(session);
          diagnostic?.at("policy_validation");
          // Consume historical pending consent, but never exchange its code or
          // redirect it into a retired screen (including denied callbacks).
          if (!pending.normalWrite && pending.scope === CAPTURE_SCOPE)
            throw new OAuthError(410, "CAPTURE_PILOT_RETIRED");
          if (pilotOnly) requirePilotProject(pilot, pending.project);
          if (callback.error) {
            diagnostic?.result(
              callback.error === "access_denied"
                ? "authorization_denied"
                : "authorization_error",
              "rejected",
            );
            return res.redirect(
              303,
              `${origin}${returnPath}?archidocAuth=${callback.error === "access_denied" ? "denied" : "failed"}`,
            );
          }
          diagnostic?.at("token_preparation");
          if (pending.normalWrite && !normalConsentEnabled())
            throw new OAuthError(503, "NORMAL_CONSENT_NOT_READY");
          const tokens = await protocol.tokens(
            {
              grant_type: "authorization_code",
              code: callback.code!,
              redirect_uri: callbackUrl,
              code_verifier: pending.verifier,
            },
            diagnostic,
            undefined,
            pending.scope || SCOPE,
          );
          diagnostic?.at("identity_validation");
          const identity = await verifyIssued(
            tokens,
            pending.project,
            undefined,
            pending.scope || SCOPE,
          );
          // Avoid mixing different ARCHIDOC accounts within one browser session.
          diagnostic?.at("grant_cleanup");
          const replaced = Object.entries(session.grants).filter(
            ([p, g]) => p === pending.project || g.subject !== identity.subject,
          );
          for (const [p, grant] of replaced) {
            delete session.grants[p];
            try {
              await protocol.revoke(grant.refresh);
            } catch {
              /* local removal is unconditional */
            }
          }
          Object.defineProperty(session.grants, pending.project, {
            value: {
              access: tokens.access_token,
              refresh: tokens.refresh_token,
              subject: identity.subject,
              scope: tokens.scope,
              ...(pending.normalWrite ? { normalWriteConsent: true } : {}),
              expires: Math.min(
                identity.expiresAt,
                Date.now() + tokens.expires_in * 1000,
              ),
            },
            writable: true,
            configurable: true,
            enumerable: true,
          });
          // Regenerate the authenticated cookie secret while retaining a stable
          // internal lock lineage. A queued logout on the previous cookie must still
          // remove this session; otherwise a callback could resurrect it after logout.
          session.logoutCsrf = [
            ...(session.logoutCsrf || []),
            session.csrf,
          ].slice(-50);
          session.csrf = random();
          session.credential = random();
          diagnostic?.at("token_persistence");
          await locked.save(session);
          res.cookie(COOKIE, `${id}.${session.credential}`, cookieOptions);
          diagnostic?.at("success");
          diagnostic?.result("none", "success");
          return res.redirect(
            303,
            `${origin}${returnPath}?archidocAuth=connected`,
          );
        });
      } catch (error) {
        diagnostic?.caught(
          error instanceof OAuthError ? error.code : undefined,
        );
        // Once binding is proven, never leave code/state in the displayed URL,
        // including token, introspection, and persistence failures.
        if (validatedCallback)
          return res.redirect(
            303,
            `${safeOrigin}${safeReturnPath}?archidocAuth=failed`,
          );
        const safe =
          error instanceof OAuthError
            ? error
            : new OAuthError(503, "AUTH_NOT_AVAILABLE");
        if (kind === "status" || kind === "rooms") {
          // Explicit allowlist: never log request queries, tokens, identities,
          // cookies, upstream bodies or untrusted upstream error strings.
          const known = new Set([
            "PILOT_PROJECT_FORBIDDEN",
            "PILOT_WEB_ONLY",
            "PILOT_NOT_AVAILABLE",
            "invalid_token",
            "insufficient_scope",
            "invalid_request",
            "INVALID_INTEGRATION_CREDENTIAL",
            "AUTH_NOT_AVAILABLE",
            "OAUTH_DISCOVERY_INVALID",
            "SESSION_REQUIRED",
          ]);
          console.warn("oauth_read_failure", {
            kind,
            status: safe.status,
            code: known.has(safe.code) ? safe.code : "OTHER_AUTH_FAILURE",
          });
        }
        if (safe.retryAfter) res.set("Retry-After", safe.retryAfter);
        if (safe.code === "invalid_token")
          res.set("WWW-Authenticate", 'Bearer error="invalid_token"');
        if (safe.code === "insufficient_scope")
          res.set(
            "WWW-Authenticate",
            `Bearer error="insufficient_scope", scope="${SCOPE}"`,
          );
        return res.status(safe.status).json({ error: safe.code });
      }
    };
  // Public routing metadata only: no subject, credentials, session or room data.
  // Every native read still verifies the grant, client, pinned subject/project
  // and room scope through current upstream introspection.
  router.get("/auth/archidoc/native-rooms", (req, res) => {
    res.set({
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer",
    });
    if (Object.keys(req.query).length || req.headers.authorization)
      return res.status(400).json({ error: "INVALID_REQUEST" });
    const config = (options.config || configuration)();
    if (config?.profile !== "production" || !config.pilot?.enabled)
      return res.json({ enabled: false });
    return res.json({ enabled: true, projectId: config.pilot.projectId });
  });
  router.get("/auth/archidoc/status", run("status"));
  router.get("/auth/archidoc/pilot", run("pilot"));
  router.post("/auth/archidoc/normal/start", run("start"));
  router.post("/auth/archidoc/start", run("start"));
  router.all("/auth/archidoc/capture/start", rejectRetiredCapture);
  router.get("/auth/archidoc/callback", run("callback"));
  router.post("/auth/archidoc/logout", run("logout"));
  router.get("/project-rooms", run("rooms"));
  return router;
}
export const oauthRouter = createOAuthRouter();
