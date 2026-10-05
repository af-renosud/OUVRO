import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { browserId, csrf, equal } from "./router";
import {
  configuration,
  Protocol,
  OAuthError,
  type Config,
  type Transport,
} from "./protocol";
import { PostgresSessionStore, type SessionStore, type Session } from "./store";
import {
  CAPTURE_SCOPE,
  sameScopes,
  photoSchema,
  captureSchema,
  captureTestId,
} from "./capture-policy";
import { oauthCallback } from "../../shared/archidoc-oauth-profile";
import { parseProjectRooms } from "../../shared/project-rooms";

const projectResponse = z.object({
  project: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    location: z.string(),
    status: z.string(),
    clientName: z.string(),
  }),
});
const uploadResponse = z.object({
  uploadURL: z.string().url(),
  uploadTicket: z.string().min(1).max(16384),
  expiresAt: z.string().datetime({ offset: true }),
  method: z.literal("PUT"),
  headers: z.record(z.string(), z.string()),
});
const submitResponse = z.object({
  archidocSnagId: z.string().min(1).max(200),
  duplicate: z.boolean(),
});

function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new OAuthError(400, "INVALID_REQUEST");
  return result.data;
}

function validateUpload(value: unknown, contentType: string) {
  const result = uploadResponse.safeParse(value);
  if (!result.success) throw new OAuthError(502, "INVALID_UPLOAD_RESPONSE");
  const upload = result.data;
  const url = new URL(upload.uploadURL);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    Date.parse(upload.expiresAt) <= Date.now() ||
    Date.parse(upload.expiresAt) > Date.now() + 16 * 60_000 ||
    Object.entries(upload.headers).some(
      ([key, value]) =>
        !/^(content-type|content-md5|x-goog-[a-z0-9-]+)$/i.test(key) ||
        /[\r\n]/.test(value) ||
        (/^content-type$/i.test(key) && value !== contentType),
    )
  )
    throw new OAuthError(502, "INVALID_UPLOAD_RESPONSE");
  return upload;
}

/** Only delegated, pinned-project routes. Legacy paths remain behind the deny gate. */
export function createCaptureRouter(
  options: {
    config?: () => Config | undefined;
    store?: SessionStore;
    transport?: Transport;
  } = {},
) {
  const router = Router();
  let persistent: SessionStore | undefined;
  const run =
    (action: "status" | "project" | "rooms" | "uploads" | "snags") =>
    async (req: Request, res: Response) => {
      res.set({
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer",
      });
      try {
        const config = (options.config || configuration)();
        if (
          !config?.captureEnabled ||
          config.profile !== "production" ||
          !config.pilot?.enabled
        ) {
          if (action === "status")
            return res.json({ enabled: false, connected: false });
          throw new OAuthError(503, "CAPTURE_NOT_AVAILABLE");
        }
        const policy = config.pilot;
        const normal = req.path.startsWith("/photo-captures/");
        const testLocalId = captureTestId(config.captureTestLocalId);
        const singleCaptureLocalId = captureTestId(config.singleCaptureLocalId);
        const single =
          normal &&
          !!singleCaptureLocalId &&
          req.body?.localId === singleCaptureLocalId;
        // The controlled release may upload/submit only one explicitly nominated
        // record across tabs, sessions and devices. Never drain an existing queue.
        if (action === "uploads" || action === "snags") {
          if (singleCaptureLocalId && !normal)
            throw new OAuthError(403, "CAPTURE_TEST_ONLY");
          if (normal && singleCaptureLocalId && !single)
            throw new OAuthError(403, "CAPTURE_TEST_ONLY");
          if (normal && !config.normalCaptureEnabled && !single)
            throw new OAuthError(503, "NORMAL_CAPTURE_NOT_AVAILABLE");
          if (
            single &&
            action === "snags" &&
            (req.body?.severity !== "minor" ||
              req.body?.location ||
              req.body?.contractorName)
          )
            throw new OAuthError(400, "INVALID_REQUEST");
          if (!testLocalId)
            throw new OAuthError(503, "CAPTURE_TEST_NOT_CONFIGURED");
          if (!normal && req.body?.localId !== testLocalId)
            throw new OAuthError(403, "CAPTURE_TEST_ONLY");
          if (action === "uploads" && req.body?.contentType !== "image/jpeg")
            throw new OAuthError(400, "CAPTURE_TEST_ONLY");
          if (
            action === "snags" &&
            (req.body?.type !== "defaut" ||
              typeof req.body?.title !== "string" ||
              (!normal && !req.body.title.startsWith("TEST — ")))
          )
            throw new OAuthError(400, "CAPTURE_TEST_ONLY");
        }
        // Consent and synthetic upload authorization may be approved before
        // creating any item. Publishing or enabling consent never enables sends.
        if (
          action === "snags" &&
          config.captureDispatchEnabled !== true &&
          !single
        )
          throw new OAuthError(503, "CAPTURE_DISPATCH_PAUSED");
        if (req.headers.authorization !== undefined)
          throw new OAuthError(403, "PILOT_WEB_ONLY");
        if (
          Object.keys(req.query).length ||
          (Buffer.isBuffer(req.rawBody) && req.rawBody.length > 20_000)
        )
          throw new OAuthError(400, "INVALID_REQUEST");
        if (action !== "status" && req.params.projectId !== policy.projectId)
          throw new OAuthError(403, "PROJECT_FORBIDDEN");
        const cookie = browserId(req);
        if (!cookie) {
          if (action === "status")
            return res.json({ enabled: true, connected: false });
          throw new OAuthError(401, "SESSION_REQUIRED");
        }
        const [id, credential] = cookie.split(".");
        const store =
          options.store ||
          (persistent ??= new PostgresSessionStore(
            config.databaseUrl,
            config.key,
            "production",
          ));
        const protocol = new Protocol(config, options.transport);
        return await store.lock(id, async (locked) => {
          const session: Session | undefined = await locked.load();
          if (
            !session ||
            session.profile !== "production" ||
            session.expires <= Date.now() ||
            !equal(credential, session.credential) ||
            session.policyFingerprint !== policy.fingerprint
          )
            throw new OAuthError(401, "SESSION_REQUIRED");
          if (req.method === "POST")
            csrf(req, session, new URL(oauthCallback("production")).origin);
          const grant = Object.hasOwn(session.grants, policy.projectId)
            ? session.grants[policy.projectId]
            : undefined;
          if (
            !grant ||
            !sameScopes(grant.scope, CAPTURE_SCOPE) ||
            !testLocalId ||
            grant.captureTestLocalId !== testLocalId
          ) {
            if (action === "status")
              return res.json({
                enabled: true,
                connected: false,
                requiresConsent: true,
              });
            throw new OAuthError(403, "insufficient_scope");
          }
          if (grant.subject !== policy.subject)
            throw new OAuthError(403, "PROJECT_FORBIDDEN");
          // No proactive/uncertain refresh of write credentials. Expiry requires
          // explicit reconnection via the existing durable, encrypted OAuth flow.
          await protocol.identity(
            grant.access,
            policy.projectId,
            "ouvro-web",
            policy.subject,
            CAPTURE_SCOPE,
          );
          if (action === "status")
            return res.json({
              enabled: true,
              connected: true,
              dispatchEnabled: config.captureDispatchEnabled === true,
              testLocalId: testLocalId ?? null,
              normalCaptureEnabled: config.normalCaptureEnabled === true,
              singleCaptureLocalId: singleCaptureLocalId ?? null,
              projectId: policy.projectId,
            });
          const base = `/api/ouvro/capture-pilot/projects/${encodeURIComponent(policy.projectId)}`;
          if (action === "project") {
            const data = projectResponse.safeParse(
              await protocol.request(base, undefined, grant.access),
            );
            if (!data.success || data.data.project.id !== policy.projectId)
              throw new OAuthError(502, "INVALID_PROJECT_RESPONSE");
            return res.json(data.data);
          }
          if (action === "rooms") {
            const data = await protocol.request(
              `/api/ouvro/projects/${encodeURIComponent(policy.projectId)}/rooms`,
              undefined,
              grant.access,
            );
            let rooms;
            try {
              rooms = parseProjectRooms(data, policy.projectId);
            } catch {
              throw new OAuthError(502, "INVALID_ROOM_REFERENCES");
            }
            return res.json({ projectId: policy.projectId, rooms });
          }
          session.captureUploads ??= {};
          if (action === "uploads") {
            const photo = parsed(photoSchema, req.body);
            const prior = session.captureUploads[photo.localId];
            if (
              prior &&
              (prior.projectId !== policy.projectId ||
                prior.subject !== policy.subject ||
                JSON.stringify(prior.photo) !== JSON.stringify(photo))
            )
              throw new OAuthError(409, "IDEMPOTENCY_CONFLICT");
            if (!prior && Object.keys(session.captureUploads).length >= 100)
              throw new OAuthError(429, "CAPTURE_QUEUE_FULL");
            // Reuse a live issuance after a lost response, never silently change bytes.
            if (prior && Date.parse(prior.expiresAt) > Date.now() + 5000)
              return res.json({
                uploadURL: prior.uploadURL,
                expiresAt: prior.expiresAt,
                method: "PUT",
                headers: prior.headers,
              });
            const upload = validateUpload(
              await protocol.request(
                `${base}/uploads`,
                undefined,
                grant.access,
                undefined,
                undefined,
                photo,
              ),
              photo.contentType,
            );
            session.captureUploads[photo.localId] = {
              projectId: policy.projectId,
              subject: policy.subject,
              photo,
              ticket: upload.uploadTicket,
              uploadURL: upload.uploadURL,
              expiresAt: upload.expiresAt,
              headers: upload.headers,
              ...(prior?.submitted ? { submitted: prior.submitted } : {}),
            };
            // Tickets/URLs stay in the existing encrypted server session, never
            // returned as tickets, logged, or saved to browser storage.
            await locked.save(session);
            const publicUpload = {
              uploadURL: upload.uploadURL,
              expiresAt: upload.expiresAt,
              method: "PUT",
              headers: upload.headers,
            };
            return res.status(201).json(publicUpload);
          }
          const capture = parsed(captureSchema, req.body);
          const upload = session.captureUploads[capture.localId];
          if (!upload) throw new OAuthError(409, "UPLOAD_EXPIRED");
          if (upload.photo.contentType !== "image/jpeg")
            throw new OAuthError(400, "CAPTURE_TEST_ONLY");
          if (
            upload.subject !== policy.subject ||
            upload.projectId !== policy.projectId
          )
            throw new OAuthError(403, "PROJECT_FORBIDDEN");
          if (
            upload.submitted &&
            JSON.stringify(upload.submitted) !== JSON.stringify(capture)
          )
            throw new OAuthError(409, "IDEMPOTENCY_CONFLICT");
          upload.submitted = capture;
          // Persist immutable request BEFORE dispatch: a timeout cannot allow edits.
          await locked.save(session);
          const result = submitResponse.safeParse(
            await protocol.request(
              `${base}/snags`,
              undefined,
              grant.access,
              undefined,
              undefined,
              { ...capture, uploadTicket: upload.ticket },
            ),
          );
          if (!result.success)
            throw new OAuthError(502, "INVALID_CAPTURE_RESPONSE");
          // Retain signed ticket even after acknowledgement: a lost browser response
          // must replay the exact signed receipt, including after upload expiry.
          return res
            .status(result.data.duplicate ? 200 : 201)
            .json(result.data);
        });
      } catch (error) {
        const safe =
          error instanceof OAuthError
            ? error
            : new OAuthError(503, "CAPTURE_UNAVAILABLE");
        if (safe.retryAfter) res.set("Retry-After", safe.retryAfter);
        return res.status(safe.status).json({ error: safe.code });
      }
    };
  router.get("/capture-pilot/status", run("status"));
  router.get("/capture-pilot/projects/:projectId", run("project"));
  router.get("/capture-pilot/projects/:projectId/rooms", run("rooms"));
  router.post("/capture-pilot/projects/:projectId/uploads", run("uploads"));
  router.post("/capture-pilot/projects/:projectId/snags", run("snags"));
  router.use("/capture-pilot", (_req, res) =>
    res.status(403).json({ error: "ACCESS_DENIED" }),
  );
  router.get("/photo-captures/projects/:projectId", run("project"));
  router.get("/photo-captures/projects/:projectId/rooms", run("rooms"));
  router.post("/photo-captures/projects/:projectId/uploads", run("uploads"));
  router.post("/photo-captures/projects/:projectId/snags", run("snags"));
  router.use("/photo-captures", (_req, res) =>
    res.status(403).json({ error: "ACCESS_DENIED" }),
  );
  return router;
}

export const captureRouter = createCaptureRouter();
