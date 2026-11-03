import express, { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import {
  MAX_SIGNOFF_FILE,
  attachmentSchema,
  authorSchema,
  requestKey,
  signoffPayloadSchema,
  signoffProjectId,
  signoffRecordSchema,
} from "../../shared/signoffs";
import { archidocAuthHeaders, requireArchidocUrl } from "./archidoc-helpers";
import { OAuthError } from "../oauth/protocol";
import {
  createSignoffAuthorizer,
  createAuthorityCodec,
  type AuthorityCodec,
  type SignoffAuthorizer,
} from "../oauth/signoff-authority";
export type {
  SignoffIdentity,
  SignoffAuthorizer,
} from "../oauth/signoff-authority";

export class SignoffError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export const authorizeSignoff = createSignoffAuthorizer();
const positiveId = z.coerce.number().int().positive().safe();
const directorySchema = z.object({
  contractors: z.array(
    z.object({
      id: signoffProjectId,
      name: z.string(),
      email: z.string().nullable(),
      contacts: z.array(
        z.object({
          id: z.number().int().positive(),
          name: z.string(),
          email: z.string().nullable(),
          is_primary: z.boolean(),
        }),
      ),
    }),
  ),
});
export function fileSignatureMatches(bytes: Uint8Array, mime: string) {
  const b = Buffer.from(bytes);
  switch (mime) {
    case "application/pdf":
      return b.subarray(0, 5).toString() === "%PDF-";
    case "image/jpeg":
      return b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255;
    case "image/png":
      return b
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case "image/webp":
      return (
        b.subarray(0, 4).toString() === "RIFF" &&
        b.subarray(8, 12).toString() === "WEBP"
      );
    default:
      return false;
  }
}
export function createSignoffsRouter(
  deps: {
    authorize?: SignoffAuthorizer;
    transport?: typeof fetch;
    validateOrigin?: RequestHandler;
    headers?: () => Record<string, string> | null;
    enabled?: () => boolean;
    authority?: AuthorityCodec;
  } = {},
) {
  const router = Router();
  const authorize = deps.authorize ?? authorizeSignoff;
  const transport = deps.transport ?? fetch;
  const authority = deps.authority ?? createAuthorityCodec();
  router.use("/signoffs/:projectId", async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!(deps.enabled?.() ?? process.env.OUVRO_SIGNOFFS_ENABLED !== "false"))
        throw new SignoffError(503, "SIGNOFFS_DISABLED");
      const projectId = signoffProjectId.parse(req.params.projectId);
      const identity = await authorize(req, projectId);
      if (identity.projectId !== projectId)
        throw new SignoffError(403, "PROJECT_FORBIDDEN");
      res.locals.signoffIdentity = {
        projectId,
        author: authorSchema.parse(identity.author),
      };
      next();
    } catch (error) {
      respondError(res, error);
    }
  });
  router.use("/signoffs/:projectId", deps.validateOrigin ?? requireArchidocUrl);
  async function upstream(
    res: express.Response,
    suffix: string,
    method = "GET",
    body?: unknown,
  ) {
    const headers = deps.headers
      ? deps.headers()
      : archidocAuthHeaders("Sign-offs");
    if (!headers) throw new SignoffError(503, "SIGNOFFS_DISABLED");
    const origin = new URL(res.locals.archidocApiUrl);
    if (
      !["https:", "http:"].includes(origin.protocol) ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    )
      throw new SignoffError(503, "INVALID_CONFIGURED_ORIGIN");
    const multipart = body instanceof FormData;
    const cleanHeaders: Record<string, string> = {
      Authorization: headers.Authorization,
    };
    if (!multipart) cleanHeaders["Content-Type"] = "application/json";
    const response = await transport(
      `${origin.origin}/api/ouvro/projects/${encodeURIComponent(res.locals.signoffIdentity.projectId)}/signoffs${suffix}`,
      {
        method,
        headers: cleanHeaders,
        redirect: "error",
        signal: AbortSignal.timeout(25000),
        body:
          body === undefined
            ? undefined
            : multipart
              ? body
              : JSON.stringify(body),
      },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const code =
        typeof data?.error === "string" && /^[A-Z_]{1,80}$/.test(data.error)
          ? data.error
          : "SIGNOFF_REQUEST_FAILED";
      throw new SignoffError(response.status, code);
    }
    return { status: response.status, data };
  }
  const handler =
    (
      fn: (req: Request, res: express.Response) => Promise<void>,
    ): RequestHandler =>
    (req, res) => {
      void fn(req, res).catch((e) => respondError(res, e));
    };
  function sendRecord(
    res: express.Response,
    response: { status: number; data: unknown },
    id?: number,
    key?: string,
  ) {
    const data = response.data as { signoff?: unknown; replayed?: boolean };
    const signoff = signoffRecordSchema.parse(data?.signoff);
    if (
      signoff.project_id !== res.locals.signoffIdentity.projectId ||
      (id !== undefined && signoff.id !== id) ||
      (key !== undefined && signoff.request_key !== key)
    )
      throw new SignoffError(502, "INVALID_RESPONSE");
    res.status(response.status).json({
      ...(typeof data.replayed === "boolean"
        ? { replayed: data.replayed }
        : {}),
      signoff,
    });
  }
  router.post(
    "/signoffs/:projectId/authority",
    handler(async (req, res) => {
      const { request_key } = z
        .object({ request_key: requestKey })
        .strict()
        .parse(req.body);
      res.json({
        authority: authority.freeze(res.locals.signoffIdentity, request_key),
      });
    }),
  );
  router.get(
    "/signoffs/:projectId/recipients",
    handler(async (_req, res) => {
      const result = await upstream(res, "/recipients");
      res.status(result.status).json(directorySchema.parse(result.data));
    }),
  );
  router.get(
    "/signoffs/:projectId/submissions/:key",
    handler(async (req, res) => {
      const key = requestKey.parse(req.params.key);
      sendRecord(
        res,
        await upstream(res, `/submissions/${encodeURIComponent(key)}`),
        undefined,
        key,
      );
    }),
  );
  router.get(
    "/signoffs/:projectId",
    handler(async (req, res) => {
      const before =
        req.query.before_id === undefined
          ? undefined
          : positiveId.parse(req.query.before_id);
      const result = await upstream(
        res,
        before ? `/?before_id=${before}` : "/",
      );
      const data = z
        .object({
          signoffs: z
            .array(
              z.object({
                id: z.number().int().positive(),
                request_key: requestKey,
              }),
            )
            .max(50),
          next_before_id: z.number().int().positive().nullable(),
        })
        .parse(result.data);
      res.status(result.status).json(data);
    }),
  );
  router.get(
    "/signoffs/:projectId/:id",
    handler(async (req, res) => {
      const id = positiveId.parse(req.params.id);
      sendRecord(res, await upstream(res, `/${id}`), id);
    }),
  );
  router.post(
    "/signoffs/:projectId",
    handler(async (req, res) => {
      const { authority: frozen, ...input } = z
        .object({
          authority: z.string().min(1).max(4096),
        })
        .passthrough()
        .parse(req.body);
      const payload = signoffPayloadSchema.parse(input);
      const author = authority.read(
        frozen,
        res.locals.signoffIdentity,
        payload.request_key,
      );
      // Upload references are private durable paths, never user-provided web links.
      for (const attachment of payload.attachments) {
        const configured = new URL(res.locals.archidocApiUrl);
        const ref = new URL(attachment.url, configured);
        if (
          ref.origin !== configured.origin ||
          !ref.pathname.startsWith("/objects/") ||
          ref.username ||
          ref.password ||
          ref.search ||
          ref.hash
        )
          throw new SignoffError(400, "INVALID_ATTACHMENT_REFERENCE");
      }
      // Validate the displayed email against the current directory, not mobile claims.
      const directory = directorySchema.parse(
        (await upstream(res, "/recipients")).data,
      );
      const company = directory.contractors.find(
        (c) => c.id === payload.contractor_id,
      );
      const email =
        payload.contractor_contact_id === null
          ? company?.email
          : company?.contacts.find(
              (c) => c.id === payload.contractor_contact_id,
            )?.email;
      if (!email || email !== payload.recipient_email)
        throw new SignoffError(409, "RECIPIENT_CHANGED");
      sendRecord(
        res,
        await upstream(res, "/", "POST", {
          ...payload,
          author,
        }),
        undefined,
        payload.request_key,
      );
    }),
  );
  router.post(
    "/signoffs/:projectId/:id/send",
    handler(async (req, res) => {
      z.object({})
        .strict()
        .parse(req.body ?? {});
      const id = positiveId.parse(req.params.id);
      sendRecord(res, await upstream(res, `/${id}/send`, "POST", {}), id);
    }),
  );
  router.post(
    "/signoffs/:projectId/attachments",
    express.raw({
      type: "multipart/form-data",
      limit: MAX_SIGNOFF_FILE + 64 * 1024,
    }),
    handler(async (req, res) => {
      const contentType = req.header("content-type") ?? "";
      if (!Buffer.isBuffer(req.body))
        throw new SignoffError(400, "INVALID_ATTACHMENT");
      let form: FormData;
      try {
        form = (await new Response(new Uint8Array(req.body), {
          headers: { "Content-Type": contentType },
        }).formData()) as unknown as FormData;
      } catch {
        throw new SignoffError(400, "INVALID_ATTACHMENT");
      }
      const entries = [...form.entries()];
      if (
        entries.length !== 1 ||
        entries[0][0] !== "file" ||
        typeof entries[0][1] === "string"
      )
        throw new SignoffError(400, "INVALID_ATTACHMENT");
      const file = entries[0][1];
      if (
        !file.size ||
        file.size > MAX_SIGNOFF_FILE ||
        !file.name ||
        file.name.length > 500 ||
        !fileSignatureMatches(
          new Uint8Array(await file.arrayBuffer()),
          file.type,
        )
      )
        throw new SignoffError(400, "INVALID_ATTACHMENT");
      const result = await upstream(res, "/attachments", "POST", form);
      res
        .status(result.status)
        .json({ attachment: attachmentSchema.parse(result.data?.attachment) });
    }),
  );
  router.use(
    (
      error: unknown,
      _req: Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      respondError(res, error);
    },
  );
  return router;
}
function respondError(res: express.Response, error: unknown) {
  if (error instanceof SignoffError || error instanceof OAuthError)
    res.status(error.status).json({ error: error.code });
  else if (error instanceof z.ZodError)
    res.status(400).json({ error: "INVALID_SIGNOFF_PAYLOAD" });
  else if ((error as { type?: string })?.type === "entity.too.large")
    res.status(413).json({ error: "ATTACHMENT_TOO_LARGE" });
  else res.status(502).json({ error: "SIGNOFF_REQUEST_UNCONFIRMED" });
}
