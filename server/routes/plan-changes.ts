import {
  Router,
  type Request,
  type Response as ExpressResponse,
  type NextFunction,
} from "express";
import {
  requireArchidocUrl,
  archidocFetch,
  archidocAuthHeaders,
  formatServerError,
} from "./archidoc-helpers";
import { looksLikeRouteNotDeployed } from "./notes";
import {
  PLAN_CHANGE_MAX_MEDIA,
  PLAN_CHANGE_MEDIA_NOT_FOUND_CODES,
  isPlanChangeTooLargeMessage,
  normalizePlanChangeMime,
  validatePlanChangeContent,
  type PlanChangePayload,
  type PlanChangeSubmitFailure,
  type PlanChangeSubmitSuccess,
} from "../../shared/plan-change";

/**
 * BFF proxy for ARCHIDOC "Plan Changes" (Modification de plan). Photos and
 * videos are uploaded beforehand through /api/uploads/request-url exactly as
 * for snags; this route only forwards the record with the server-held Bearer
 * key. Clients send `media` (older builds send `photos`); ARCHIDOC always
 * receives `media`.
 */

const PLAN_CHANGE_TIMEOUT_MS = 30_000;
const MAX_ROOM_LENGTH = 500;

export type ArchidocPlanChangeResult = {
  status: number;
  bodyText: string;
};

export type PlanChangesRouterDeps = {
  forward?: (
    archidocApiUrl: string,
    payload: PlanChangePayload,
    headers: Record<string, string>,
  ) => Promise<ArchidocPlanChangeResult>;
  authHeaders?: () => Record<string, string> | null;
  validateArchidocUrl?: (
    req: Request,
    res: ExpressResponse,
    next: NextFunction,
  ) => void;
};

async function defaultForward(
  archidocApiUrl: string,
  payload: PlanChangePayload,
  headers: Record<string, string>,
): Promise<ArchidocPlanChangeResult> {
  const response = await archidocFetch(
    `${archidocApiUrl}/api/ouvro/plan-changes`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      timeout: PLAN_CHANGE_TIMEOUT_MS,
    },
  );
  return { status: response.status, bodyText: await response.text() };
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

/** Collects any object paths ARCHIDOC reports as missing, in any common shape. */
function missingObjectPaths(body: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === "string" && v.trim()) out.add(v.trim());
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      visit(o.objectPath);
      visit(o.objectPaths);
    }
  };
  visit(body.objectPath);
  visit(body.objectPaths);
  visit(body.missing);
  visit(body.media);
  visit(body.photos);
  visit(body.details);
  return Array.from(out);
}

export function validatePlanChangeBody(
  body: Record<string, unknown>,
): { payload: PlanChangePayload } | { error: string } {
  const localId = str(body.localId);
  if (!localId) return { error: "Missing required field: localId" };
  const projectId = str(body.projectId);
  if (!projectId) return { error: "Missing required field: projectId" };
  for (const key of ["title", "description", "room", "capturedBy"] as const) {
    if (body[key] !== undefined && typeof body[key] !== "string")
      return { error: `${key} must be a string` };
  }
  const title = str(body.title);
  const description = str(body.description);
  const room = str(body.room);
  if (room && room.length > MAX_ROOM_LENGTH)
    return { error: `room exceeds ${MAX_ROOM_LENGTH} characters` };
  const field = body.media !== undefined ? "media" : "photos";
  const rawValue = body[field];
  if (rawValue !== undefined && !Array.isArray(rawValue))
    return { error: `${field} must be an array` };
  const rawMedia = (rawValue as unknown[] | undefined) ?? [];
  if (rawMedia.length > PLAN_CHANGE_MAX_MEDIA)
    return {
      error: `At most ${PLAN_CHANGE_MAX_MEDIA} photos or videos are allowed`,
    };
  const media: PlanChangePayload["media"] = [];
  for (const raw of rawMedia) {
    if (!raw || typeof raw !== "object")
      return { error: `Each ${field} item must be an object` };
    const p = raw as Record<string, unknown>;
    const objectPath = str(p.objectPath);
    if (!objectPath) return { error: `${field}.objectPath is required` };
    const mimeType = normalizePlanChangeMime(str(p.mimeType));
    if (!mimeType)
      return {
        error: `${field}.mimeType must be image/jpeg, image/png, image/heic, video/quicktime or video/mp4`,
      };
    const fileName = str(p.fileName);
    media.push({ objectPath, mimeType, ...(fileName ? { fileName } : {}) });
  }
  const contentError = validatePlanChangeContent({
    title,
    description,
    mediaCount: media.length,
  });
  if (contentError)
    return {
      error:
        title || description || media.length
          ? contentError
          : "At least one of media, title or description is required",
    };
  let capturedAt: string | undefined;
  if (body.capturedAt !== undefined) {
    const parsed =
      typeof body.capturedAt === "string" ? Date.parse(body.capturedAt) : NaN;
    if (Number.isNaN(parsed))
      return { error: "capturedAt must be an ISO 8601 date" };
    capturedAt = new Date(parsed).toISOString();
  }
  const capturedBy = str(body.capturedBy);
  return {
    payload: {
      localId,
      projectId,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      media,
      ...(room ? { room } : {}),
      ...(capturedAt ? { capturedAt } : {}),
      ...(capturedBy ? { capturedBy } : {}),
    },
  };
}

export function createPlanChangesRouter(
  deps: PlanChangesRouterDeps = {},
): Router {
  const router = Router();
  const forward = deps.forward ?? defaultForward;
  const authHeaders =
    deps.authHeaders ?? (() => archidocAuthHeaders("Plan Change"));
  const validate = deps.validateArchidocUrl ?? requireArchidocUrl;

  router.post(
    "/plan-changes/submit",
    validate,
    async (req: Request, res: ExpressResponse) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const localId = str(body.localId) ?? "unknown";
      const fail = (
        status: number,
        f: Omit<PlanChangeSubmitFailure, "success" | "localId">,
      ) =>
        res.status(status).json({
          success: false,
          localId,
          ...f,
        } satisfies PlanChangeSubmitFailure);

      const checked = validatePlanChangeBody(body);
      if ("error" in checked)
        return fail(400, { error: checked.error, code: "VALIDATION_FAILED" });

      const headers = authHeaders();
      if (!headers)
        return fail(500, {
          error: "Server misconfigured: OUVRO_API_KEY is not set",
          code: "MISSING_API_KEY",
        });

      try {
        const { status, bodyText } = await forward(
          res.locals.archidocApiUrl as string,
          checked.payload,
          headers,
        );
        const data = parseJson(bodyText);

        if (status >= 200 && status < 300) {
          const id =
            data &&
            (typeof data.id === "number" ? String(data.id) : str(data.id));
          const reference = data ? str(data.reference) : undefined;
          const duplicate = data?.duplicate === true;
          if (!id && !reference && !duplicate) {
            // The record may already exist upstream. The client keeps the same
            // localId, so a later retry is reconciled as a duplicate.
            return fail(502, {
              error:
                "ARCHIDOC response did not contain a plan-change reference.",
              code: "SUBMISSION_UNCONFIRMED",
            });
          }
          console.log(
            `[Plan Change] localId=${localId} — ${duplicate ? "duplicate" : "created"} ${reference ?? id ?? ""}`,
          );
          return res.status(200).json({
            success: true,
            localId,
            ...(id ? { id } : {}),
            ...(reference ? { reference } : {}),
            duplicate,
          } satisfies PlanChangeSubmitSuccess);
        }

        if (looksLikeRouteNotDeployed(status, bodyText)) {
          console.warn(
            `[Plan Change] localId=${localId} — ARCHIDOC plan-changes route not deployed (HTML 404)`,
          );
          return fail(503, {
            error:
              "ARCHIDOC n'a pas encore activé les modifications de plan. La capture reste en attente.",
            code: "ENDPOINT_NOT_LIVE",
          });
        }

        const rawError = data ? str(data.error) : undefined;
        const code =
          (data ? str(data.code) : undefined) ??
          (rawError && /^[A-Z][A-Z0-9_]+$/.test(rawError)
            ? rawError
            : undefined);
        const message =
          (data ? str(data.message) : undefined) ??
          (rawError && rawError !== code ? rawError : undefined) ??
          `ARCHIDOC error ${status}`;
        console.error(
          `[Plan Change] localId=${localId} — ARCHIDOC ${status} ${code ?? ""}: ${message.slice(0, 300)}`,
        );
        if (
          status === 422 &&
          (PLAN_CHANGE_MEDIA_NOT_FOUND_CODES as readonly string[]).includes(
            code ?? "",
          )
        )
          return fail(422, {
            error: message,
            code,
            missingObjectPaths: data ? missingObjectPaths(data) : [],
          });
        if (
          status === 400 &&
          (isPlanChangeTooLargeMessage(message) ||
            isPlanChangeTooLargeMessage(rawError))
        )
          return fail(400, { error: message, code: "FILE_TOO_LARGE" });
        // 400/401/404 pass through; 5xx keep their status so the client retries.
        return fail(status >= 400 && status < 600 ? status : 502, {
          error: message,
          ...(code ? { code } : {}),
        });
      } catch (error) {
        const { status, message } = formatServerError(error, "Plan Change");
        return fail(status === 503 || status === 504 ? status : 502, {
          error: message,
        });
      }
    },
  );

  return router;
}

export const planChangesRouter = createPlanChangesRouter();
