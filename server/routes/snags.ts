import {
  Router,
  type Request,
  type Response as ExpressResponse,
  type NextFunction,
} from "express";
import {
  requireArchidocUrl,
  archidocFetch,
  formatServerError,
} from "./archidoc-helpers";
import { composeSnagLocation } from "../../shared/snag-location";
import type { NormalWriteAuthorizer } from "../oauth/normal-write-auth";
import { OAuthError } from "../oauth/protocol";

if (!process.env.OUVRO_API_KEY && process.env.NODE_ENV !== "production") {
  console.warn(
    "[Snags] WARNING: OUVRO_API_KEY is not set — requests to Archidoc snag intake will be unauthenticated (development mode)",
  );
}

const SNAG_SUBMIT_TIMEOUT_MS = 30_000;
const CLIENT_VERSION_HEADER = "x-ouvro-client-version";

type SnagMediaInput = {
  type?: string;
  objectPath?: string;
  fileName?: string;
  publicUrl?: string;
  mimeType?: string;
  durationSeconds?: number;
};

type SnagSubmitBody = {
  localId?: string;
  projectId?: string;
  projectName?: string;
  type?: string;
  title?: string;
  description?: string;
  severity?: string;
  contractorId?: string;
  contractorName?: string;
  location?: string;
  roomSelection?: {
    projectId?: string;
    id?: string;
    reference?: string;
    name?: string;
    floor?: string;
    roomNumber?: string;
  };
  media?: SnagMediaInput[];
  capturedAt?: string;
  capturedBy?: string;
};

const ALLOWED_TYPES = new Set(["defaut", "reserve"]);
const ALLOWED_SEVERITIES = new Set(["minor", "major", "critical"]);
const ALLOWED_MEDIA_TYPES = new Set(["photo", "video", "audio"]);

export type SnagsRouterDeps = {
  /** Supply only at coordinated cutover; never fall back after denial. */
  authorizeWrite?: NormalWriteAuthorizer;
  forwardToArchidoc?: (
    archidocApiUrl: string,
    payload: Record<string, unknown>,
    clientVersion: string,
  ) => Promise<
    | { data: Record<string, unknown> }
    | { error: string; status: number; code?: string }
  >;
  validateArchidocUrl?: (
    req: Request,
    res: ExpressResponse,
    next: NextFunction,
  ) => void;
};

export async function defaultForwardToArchidoc(
  archidocApiUrl: string,
  payload: Record<string, unknown>,
  clientVersion: string,
): Promise<
  | { data: Record<string, unknown> }
  | { error: string; status: number; code?: string }
> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-OUVRO-Client-Version": clientVersion,
  };
  const apiKey = process.env.OUVRO_API_KEY;
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (process.env.NODE_ENV === "production") {
    return {
      error:
        "Server misconfigured: OUVRO_API_KEY is not set — refusing to forward unauthenticated request to Archidoc",
      status: 500,
      code: "MISSING_API_KEY",
    };
  }
  const response = await archidocFetch(`${archidocApiUrl}/api/ouvro/snags`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    timeout: SNAG_SUBMIT_TIMEOUT_MS,
  });
  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    console.error(
      `[Snags Submit] ARCHIDOC error (${response.status}):`,
      errorText,
    );
    let parsedCode: string | undefined;
    let parsedMessage: string | undefined;
    if (errorText) {
      try {
        const parsed = JSON.parse(errorText) as {
          error?: string;
          message?: string;
        };
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.error === "string") parsedCode = parsed.error;
          if (typeof parsed.message === "string")
            parsedMessage = parsed.message;
        }
      } catch {}
    }
    if (response.status === 503) {
      return {
        error:
          parsedMessage ||
          "Snag intake is not enabled on this Archidoc instance",
        status: 503,
        code: parsedCode || "FEATURE_DISABLED",
      };
    }
    return {
      error: parsedMessage || parsedCode || "Failed to submit snag to ArchiDoc",
      status: response.status,
      code: parsedCode,
    };
  }
  const data = (await response.json()) as Record<string, unknown>;
  return { data };
}

function validateMediaItem(item: SnagMediaInput): string | null {
  if (!item || typeof item !== "object") return "media item must be an object";
  if (!item.type || !ALLOWED_MEDIA_TYPES.has(item.type)) {
    return `media.type must be one of ${Array.from(ALLOWED_MEDIA_TYPES).join(", ")}`;
  }
  if (!item.objectPath || typeof item.objectPath !== "string") {
    return "media.objectPath is required";
  }
  if (!item.mimeType || typeof item.mimeType !== "string") {
    return "media.mimeType is required";
  }
  if (!item.fileName || typeof item.fileName !== "string") {
    return "media.fileName is required";
  }
  return null;
}

export function createSnagsRouter(deps: SnagsRouterDeps = {}): Router {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveForward = deps.forwardToArchidoc ?? defaultForwardToArchidoc;

  const router = Router();

  router.post(
    "/snags/submit",
    effectiveValidate,
    async (req: Request, res: ExpressResponse) => {
      const body = (req.body || {}) as SnagSubmitBody;
      const localId: string = body.localId || "unknown";

      try {
        if (!localId || localId === "unknown") {
          return res.status(400).json({
            success: false,
            error: "Missing required field: localId",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (!body.projectId) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: projectId",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (!body.type || !ALLOWED_TYPES.has(body.type)) {
          return res.status(400).json({
            success: false,
            error: `Invalid type — must be one of ${Array.from(ALLOWED_TYPES).join(", ")}`,
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (
          !body.title ||
          typeof body.title !== "string" ||
          body.title.trim().length === 0
        ) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: title",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (!body.capturedAt) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: capturedAt",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (!body.capturedBy && !deps.authorizeWrite) {
          return res.status(400).json({
            success: false,
            error: "Missing required field: capturedBy",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (!Array.isArray(body.media)) {
          return res.status(400).json({
            success: false,
            error: "media must be an array",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        for (const m of body.media) {
          const err = validateMediaItem(m);
          if (err) {
            return res.status(400).json({
              success: false,
              error: err,
              code: "VALIDATION_FAILED",
              localId,
            });
          }
        }
        if (body.severity && !ALLOWED_SEVERITIES.has(body.severity)) {
          return res.status(400).json({
            success: false,
            error: `Invalid severity — must be one of ${Array.from(ALLOWED_SEVERITIES).join(", ")}`,
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        if (
          body.roomSelection &&
          (typeof body.roomSelection !== "object" ||
            Array.isArray(body.roomSelection))
        ) {
          return res.status(400).json({
            success: false,
            error: "Invalid roomSelection",
            code: "VALIDATION_FAILED",
            localId,
          });
        }
        let composedLocation: string | undefined;
        try {
          composedLocation = composeSnagLocation(
            body.location,
            body.roomSelection,
            body.projectId,
          );
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Invalid location";
          return res
            .status(message === "ROOM_REFERENCE_UNAVAILABLE" ? 503 : 400)
            .json({
              success: false,
              error:
                message === "ROOM_REFERENCE_UNAVAILABLE"
                  ? "Queued room selection has no reference; keep capture pending until manually resolved"
                  : message,
              code:
                message === "ROOM_REFERENCE_UNAVAILABLE"
                  ? message
                  : "VALIDATION_FAILED",
              localId,
            });
        }

        const archidocApiUrl: string = res.locals.archidocApiUrl;
        const clientVersion =
          (req.header(CLIENT_VERSION_HEADER) as string) || "unknown";

        const payload: Record<string, unknown> = {
          localId,
          projectId: body.projectId,
          projectName: body.projectName || "Unknown Project",
          type: body.type,
          title: body.title,
          capturedAt: body.capturedAt,
          capturedBy: body.capturedBy,
          media: body.media,
          ...(body.description ? { description: body.description } : {}),
          ...(body.severity ? { severity: body.severity } : {}),
          ...(body.contractorId ? { contractorId: body.contractorId } : {}),
          ...(body.contractorName
            ? { contractorName: body.contractorName }
            : {}),
          ...(composedLocation ? { location: composedLocation } : {}),
        };

        const authorization = deps.authorizeWrite
          ? await deps.authorizeWrite(req)
          : undefined;
        const result = authorization
          ? { data: await authorization.forward("/api/ouvro/snags", payload) }
          : await effectiveForward(archidocApiUrl, payload, clientVersion);

        if ("error" in result) {
          return res.status(result.status).json({
            success: false,
            error: result.error,
            code: result.code,
            localId,
          });
        }

        const rawId =
          result.data?.archidocSnagId ??
          result.data?.id ??
          result.data?.snagId ??
          result.data?.snag_id;
        const archidocSnagId =
          typeof rawId === "string" &&
          rawId.trim().length > 0 &&
          rawId.length <= 200
            ? rawId.trim()
            : typeof rawId === "number" &&
                Number.isSafeInteger(rawId) &&
                rawId > 0
              ? String(rawId)
              : undefined;
        if (!archidocSnagId) {
          // The upstream operation may already have committed. Never fabricate
          // a receipt or submit again here; delegated queues retain the attempt.
          return res.status(502).json({
            success: false,
            error:
              "ARCHIDOC response did not contain a valid record ID. Verify delivery before any retry.",
            code: "SUBMISSION_UNCONFIRMED",
            localId,
          });
        }
        const deepLink: string | undefined =
          (result.data?.deepLink as string) ||
          (result.data?.deep_link as string) ||
          undefined;
        const duplicate: boolean = result.data?.duplicate === true;

        return res.status(200).json({
          success: true,
          localId,
          archidocSnagId,
          deepLink,
          duplicate,
        });
      } catch (error: unknown) {
        if (error instanceof OAuthError)
          return res.status(error.status).json({
            success: false,
            error: error.code,
            code: error.code,
            localId,
          });
        const { status, message } = formatServerError(error, "Snag Submit");
        const responseStatus = status === 503 || status === 504 ? status : 502;
        return res
          .status(responseStatus)
          .json({ success: false, error: message, localId });
      }
    },
  );

  return router;
}

export const snagsRouter = createSnagsRouter();
