import { Router, type Request, type Response } from "express";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { parseProjectRooms } from "../../shared/project-rooms";
import { PostgresSessionStore, type SessionStore, type LockedStore, type Session } from "./store";
import { Protocol, configuration, ISSUER, AUDIENCE, SCOPE, OAuthError, opaque, project, type Config, type Transport } from "./protocol";
import { oauthCallback, type OAuthProfile } from "../../shared/archidoc-oauth-profile";
import { oauthReturnPath } from "./dev-room-page";

const COOKIE = "__Host-ouvro";
const random = () => randomBytes(32).toString("base64url");
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: 30 * 86400_000 };
const querySchema = z.object({ projectId: project }).strict();
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OAuthError(400, "invalid_request");
  return parsed.data;
}
function browserId(req: Request): string | undefined {
  const cookies = (req.headers.cookie || "").split(";").map(v => v.trim()).filter(v => v.startsWith(`${COOKIE}=`));
  if (cookies.length > 1) throw new OAuthError(400, "invalid_request");
  const id = cookies[0]?.slice(COOKIE.length + 1);
  if (id && !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(id)) throw new OAuthError(400, "invalid_request");
  return id;
}
function bearer(req: Request): string | undefined {
  if (req.rawHeaders.filter((v, i) => i % 2 === 0 && v.toLowerCase() === "authorization").length > 1) throw new OAuthError(400, "invalid_request");
  const auth = req.headers.authorization;
  if (auth === undefined) return;
  if (!/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(auth) || auth.length > 8200) throw new OAuthError(401, "invalid_token");
  return auth.slice(7);
}
function csrf(req: Request, session: Session, origin: string, logout = false) {
  if (req.headers.origin !== origin || typeof req.headers["x-csrf-token"] !== "string" ||
    ![session.csrf, ...(logout ? session.logoutCsrf || [] : [])].some(token => equal(req.headers["x-csrf-token"] as string, token))) throw new OAuthError(403, "CSRF_INVALID");
}
export function createOAuthRouter(options: { config?: () => Config | undefined; store?: SessionStore; transport?: Transport } = {}) {
  const router = Router();
   const persistent = new Map<OAuthProfile, SessionStore>();
  const run = (kind: "status" | "start" | "callback" | "logout" | "rooms") => async (req: Request, res: Response) => {
    res.set({ "Cache-Control": "no-store", Pragma: "no-cache", "Referrer-Policy": "no-referrer" });
    let validatedCallback = false;
     let safeOrigin = new URL(oauthCallback("production")).origin;
      let safeReturnPath = "/";
    try {
      const config = (options.config || configuration)();
      if (!config) {
        if (kind === "status") return res.json({ enabled: false, connected: false });
        throw new OAuthError(503, kind === "rooms" ? "ROOM_AUTH_UNAVAILABLE" : "AUTH_NOT_AVAILABLE");
      }
      const protocol = new Protocol(config, options.transport);
       const profile: OAuthProfile = config.profile || "production";
       const origin = new URL(oauthCallback(profile)).origin;
       safeOrigin = origin;
       const callbackUrl = oauthCallback(profile);
      if (kind === "callback" && req.path !== "/auth/archidoc/callback") throw new OAuthError(400, "invalid_request");
      if (Buffer.byteLength(req.originalUrl) > 12000 || (Buffer.isBuffer(req.rawBody) && req.rawBody.length > 4096)) throw new OAuthError(400, "invalid_request");
      // No unknown or duplicate query parameters, including bearer credentials.
      const allowed = kind === "callback" ? ["code", "state", "error", "iss"] : kind === "status" || kind === "rooms" ? ["projectId"] : [];
       const params = new URL(req.originalUrl, origin).searchParams;
      for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length !== 1) throw new OAuthError(400, "invalid_request");
      const native = bearer(req);
      if (native && (kind === "start" || kind === "logout" || kind === "callback")) throw new OAuthError(400, "NATIVE_DIRECT_AUTH_REQUIRED");
      if (kind === "status" || kind === "rooms") {
        // Session-only bootstrap permits logout even when every grant has expired
        // or introspection is unavailable. It makes no project authorization claim.
        const bootstrap = kind === "status" && !native && req.query.projectId === undefined;
        const projectId = bootstrap ? "" : parse(querySchema, req.query).projectId;
        const respond = async (token: string, client: "ouvro-web" | "ouvro-expo-go", subject?: string, session?: Session) => {
          const identity = await protocol.identity(token, projectId, client, subject);
          if (kind === "status") return res.json({ enabled: true, connected: true, projectId, ...identity, ...(session ? { csrfToken: session.csrf } : {}) });
          const body = await protocol.request(`/api/ouvro/projects/${encodeURIComponent(projectId)}/rooms`, undefined, token);
          let rooms;
          try { rooms = parseProjectRooms(body, projectId); }
          catch { throw new OAuthError(502, "INVALID_ROOM_REFERENCES"); }
          return res.json({ projectId, rooms });
        };
        if (native) return await respond(native, "ouvro-expo-go");
        const cookie = browserId(req);
        const id = cookie?.split(".")[0] || random();
         const store = options.store || persistent.get(profile) || new PostgresSessionStore(config.databaseUrl, config.key, profile);
         if (!options.store) persistent.set(profile, store);
        return await store.lock(id, async locked => {
          let session = await locked.load();
           if (session && session.profile !== profile) throw new OAuthError(401, "SESSION_REQUIRED");
          if (session && !equal(cookie?.split(".")[1] || "", session.credential)) throw new OAuthError(401, "SESSION_REQUIRED");
          if (!session) {
            if (kind === "rooms") throw new OAuthError(401, "SESSION_REQUIRED");
             session = { profile, credential: random(), csrf: random(), expires: Date.now() + 30 * 86400_000, grants: {} };
            // Never adopt an attacker-supplied unknown session identifier.
            const fresh = random();
            await locked.rotate(fresh, session);
            res.cookie(COOKIE, `${fresh}.${session.credential}`, cookieOptions);
          }
          if (bootstrap) return res.json({ enabled: true, connected: false, csrfToken: session.csrf });
          const grant = Object.hasOwn(session.grants, projectId) ? session.grants[projectId] : undefined;
          if (!grant) {
            if (kind === "rooms") throw new OAuthError(401, "SESSION_REQUIRED");
            return res.json({ enabled: true, connected: false, projectId, csrfToken: session.csrf });
          }
          const refresh = async () => {
            // Persist a tombstone BEFORE sending a rotating refresh. Crashes and
            // uncertain replies cannot retry the spent credential.
            delete session!.grants[projectId];
            await locked.save(session!);
            const tokens = await protocol.tokens({ grant_type: "refresh_token", refresh_token: grant.refresh });
            const identity = await protocol.identity(tokens.access_token, projectId, "ouvro-web", grant.subject);
            Object.assign(grant, { access: tokens.access_token, refresh: tokens.refresh_token, expires: Math.min(identity.expiresAt, Date.now() + tokens.expires_in * 1000) });
            Object.defineProperty(session!.grants, projectId, { value: grant, enumerable: true, configurable: true, writable: true });
            await locked.save(session!);
          };
          let refreshed = false;
          try {
            if (grant.expires <= Date.now() + 5000) { await refresh(); refreshed = true; }
            try { return await respond(grant.access, "ouvro-web", grant.subject, session); }
            catch (error) {
              if (!(error instanceof OAuthError) || error.code !== "invalid_token" || refreshed) throw error;
              await refresh();
              return await respond(grant.access, "ouvro-web", grant.subject, session);
            }
          } catch (error) {
            if (error instanceof OAuthError && [401, 403, 404].includes(error.status) &&
              !["INVALID_INTEGRATION_CREDENTIAL", "INTEGRATION_NOT_CONFIGURED"].includes(error.code)) {
              delete session.grants[projectId];
              await locked.save(session);
            }
            throw error;
          }
        });
      }
      const cookie = browserId(req);
      if (!cookie) throw new OAuthError(401, "SESSION_REQUIRED");
      const [id, credential] = cookie.split(".");
       const store = options.store || persistent.get(profile) || new PostgresSessionStore(config.databaseUrl, config.key, profile);
       if (!options.store) persistent.set(profile, store);
      return await store.lock(id, async (locked: LockedStore) => {
        const session = await locked.load();
         if (!session || session.profile !== profile) throw new OAuthError(401, "SESSION_REQUIRED");
        // A prior cookie may only finish an already initiated logout, using its
        // matching session CSRF. It can never read grants or initiate authorization.
        if (kind !== "logout" && !equal(credential, session.credential)) throw new OAuthError(401, "SESSION_REQUIRED");
        if (kind !== "callback") {
           csrf(req, session, origin, kind === "logout");
          if (!req.is("application/json")) throw new OAuthError(400, "invalid_request");
          // Body supports only a single projectId or empty object. Reject duplicate
          // JSON member names, including escaped names, rather than last-wins.
          if (Buffer.isBuffer(req.rawBody)) {
            const names = [...req.rawBody.toString().matchAll(/("(?:\\.|[^"\\])*")\s*:/g)].map(m => JSON.parse(m[1]));
            if (new Set(names).size !== names.length) throw new OAuthError(400, "invalid_request");
          }
        }
        if (kind === "start") {
           await protocol.ensureDiscovery();
          const { projectId } = parse(querySchema, req.body);
          if (Object.keys(session.grants).length >= 50 && !Object.hasOwn(session.grants, projectId)) throw new OAuthError(429, "rate_limited", "60");
          const state = random(), verifier = random();
          session.pending = { state, verifier, project: projectId, expires: Date.now() + 600_000 };
          await locked.save(session);
           const url = new URL("/oauth/authorize", protocol.origin);
           url.search = new URLSearchParams({ response_type: "code", client_id: "ouvro-web", redirect_uri: callbackUrl, scope: SCOPE, resource: AUDIENCE, project_id: projectId, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }).toString();
          return res.json({ authorizationUrl: url.toString() });
        }
        if (kind === "logout") {
          parse(z.object({}).strict(), req.body);
          const grants = Object.values(session.grants);
          // Immediate durable local invalidation also cancels pending logins.
          await locked.remove();
          res.clearCookie(COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
          let confirmed = true;
          for (const grant of grants) {
            try { await protocol.revoke(grant.refresh); } catch { confirmed = false; }
          }
          return res.json({ revocationConfirmed: confirmed });
        }
        // RFC 9207 issuer identifies the authorization server, not its dev transport.
        // Optional for compatibility with the agreed original callback contract.
        const callback = parse(z.object({ iss: z.literal(ISSUER).optional(), state: z.string().regex(/^[A-Za-z0-9_-]{43}$/), code: opaque.optional(), error: z.enum(["access_denied", "invalid_request", "invalid_scope", "invalid_target", "unsupported_response_type", "temporarily_unavailable"]).optional() }).strict(), req.query);
        const pending = session.pending;
        if (!pending || pending.expires <= Date.now() || !equal(pending.state, callback.state) || Boolean(callback.code) === Boolean(callback.error)) throw new OAuthError(400, "INVALID_STATE");
        validatedCallback = true;
         const returnPath = oauthReturnPath(profile, pending.project, process.env);
         safeReturnPath = returnPath;
        delete session.pending;
        await locked.save(session);
          if (callback.error) return res.redirect(303, `${origin}${returnPath}?archidocAuth=${callback.error === "access_denied" ? "denied" : "failed"}`);
         const tokens = await protocol.tokens({ grant_type: "authorization_code", code: callback.code!, redirect_uri: callbackUrl, code_verifier: pending.verifier });
        const identity = await protocol.identity(tokens.access_token, pending.project, "ouvro-web");
        // Avoid mixing different ARCHIDOC accounts within one browser session.
        const replaced = Object.entries(session.grants).filter(([p, g]) => p === pending.project || g.subject !== identity.subject);
        for (const [p, grant] of replaced) {
          delete session.grants[p];
          try { await protocol.revoke(grant.refresh); } catch { /* local removal is unconditional */ }
        }
        Object.defineProperty(session.grants, pending.project, {
          value: { access: tokens.access_token, refresh: tokens.refresh_token, subject: identity.subject, expires: Math.min(identity.expiresAt, Date.now() + tokens.expires_in * 1000) },
          writable: true, configurable: true, enumerable: true,
        });
        // Regenerate the authenticated cookie secret while retaining a stable
        // internal lock lineage. A queued logout on the previous cookie must still
        // remove this session; otherwise a callback could resurrect it after logout.
        session.logoutCsrf = [...(session.logoutCsrf || []), session.csrf].slice(-50);
        session.csrf = random();
        session.credential = random();
        await locked.save(session);
        res.cookie(COOKIE, `${id}.${session.credential}`, cookieOptions);
          return res.redirect(303, `${origin}${returnPath}?archidocAuth=connected`);
      });
    } catch (error) {
      // Once binding is proven, never leave code/state in the displayed URL,
      // including token, introspection, and persistence failures.
        if (validatedCallback) return res.redirect(303, `${safeOrigin}${safeReturnPath}?archidocAuth=failed`);
      const safe = error instanceof OAuthError ? error : new OAuthError(503, "AUTH_NOT_AVAILABLE");
      if (safe.retryAfter) res.set("Retry-After", safe.retryAfter);
      if (safe.code === "invalid_token") res.set("WWW-Authenticate", 'Bearer error="invalid_token"');
      if (safe.code === "insufficient_scope") res.set("WWW-Authenticate", `Bearer error="insufficient_scope", scope="${SCOPE}"`);
      return res.status(safe.status).json({ error: safe.code });
    }
  };
  router.get("/auth/archidoc/status", run("status"));
  router.post("/auth/archidoc/start", run("start"));
  router.get("/auth/archidoc/callback", run("callback"));
  router.post("/auth/archidoc/logout", run("logout"));
  router.get("/project-rooms", run("rooms"));
  return router;
}
export const oauthRouter = createOAuthRouter();