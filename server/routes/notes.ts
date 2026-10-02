import { Router, type Request, type Response } from "express";
import {
  requireArchidocUrl,
  archidocFetch,
  archidocAuthHeaders,
  formatServerError,
} from "./archidoc-helpers";
import type {
  NoteSyncPayload,
  NoteSyncSuccessResponse,
  NoteSyncErrorResponse,
} from "../../shared/voice-intent-types";

/**
 * BFF proxy for the "Notes du projet" intake. The ARCHIDOC-side endpoint
 * (`POST /api/ouvro/project-notes`) is NEW and may not be deployed yet.
 * When ARCHIDOC answers with an HTML-bodied 404 ("Cannot POST ..."), the
 * route does not exist on their host yet — we surface a distinct
 * ENDPOINT_NOT_LIVE code so the client keeps notes safely queued in a
 * "waiting" state instead of burning retries.
 */
export const notesRouter = Router();

const MAX_CONTENT_LENGTH = 10000;

export function looksLikeRouteNotDeployed(
  status: number,
  bodyText: string,
): boolean {
  if (status !== 404) return false;
  // HTML "Cannot GET/POST" (Express default) or an HTML error page = route
  // missing on the host. A JSON-bodied 404 means the route exists and
  // rejected this particular payload.
  return (
    /cannot\s+(get|post)/i.test(bodyText) ||
    /<\s*(?:!doctype|html)/i.test(bodyText)
  );
}

notesRouter.post(
  "/notes/sync",
  requireArchidocUrl,
  async (req: Request, res: Response) => {
    const localId: string =
      typeof req.body?.localId === "string" ? req.body.localId : "unknown";

    try {
      const { projectId, projectName, content, createdAt, createdBy } =
        req.body as NoteSyncPayload;

      if (!localId || localId === "unknown") {
        return res.status(400).json({
          success: false,
          error: "Missing required field: localId",
          localId,
        } satisfies NoteSyncErrorResponse);
      }
      if (!projectId) {
        return res.status(400).json({
          success: false,
          error: "Missing required field: projectId",
          localId,
        } satisfies NoteSyncErrorResponse);
      }
      if (typeof content !== "string" || !content.trim()) {
        return res.status(400).json({
          success: false,
          error: "Missing required field: content",
          localId,
        } satisfies NoteSyncErrorResponse);
      }
      if (content.length > MAX_CONTENT_LENGTH) {
        return res.status(400).json({
          success: false,
          error: `content exceeds maximum length of ${MAX_CONTENT_LENGTH} characters`,
          localId,
        } satisfies NoteSyncErrorResponse);
      }

      const headers = archidocAuthHeaders("Note Sync");
      if (!headers) {
        return res.status(500).json({
          success: false,
          error: "Server misconfigured: missing ARCHIDOC credentials",
          localId,
        } satisfies NoteSyncErrorResponse);
      }

      const archidocApiUrl = res.locals.archidocApiUrl;
      const response = await archidocFetch(
        `${archidocApiUrl}/api/ouvro/project-notes`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            localId,
            projectId,
            projectName: projectName || undefined,
            content: content.trim(),
            createdAt: createdAt || new Date().toISOString(),
            createdBy: createdBy || "OUVRO Field User",
          }),
        },
      );

      if (!response.ok) {
        const bodyText = await response.text();
        if (looksLikeRouteNotDeployed(response.status, bodyText)) {
          console.warn(
            `[Note Sync] localId=${localId} — ARCHIDOC project-notes route not deployed yet (HTML 404)`,
          );
          return res.status(503).json({
            success: false,
            error:
              "ARCHIDOC n'a pas encore activé les Notes du projet. La note reste en attente et sera envoyée automatiquement.",
            code: "ENDPOINT_NOT_LIVE",
            localId,
          } satisfies NoteSyncErrorResponse);
        }
        console.error(
          `[Note Sync] localId=${localId} — ARCHIDOC error (${response.status}):`,
          bodyText.slice(0, 300),
        );
        return res.status(502).json({
          success: false,
          error: `Failed to sync note (ARCHIDOC ${response.status})`,
          localId,
        } satisfies NoteSyncErrorResponse);
      }

      const data = (await response.json()) as Record<string, unknown>;
      const archidocNoteId = String(
        data.id || data.noteId || data.note_id || `archidoc_${Date.now()}`,
      );
      console.log(
        `[Note Sync] localId=${localId} — synced, archidocNoteId=${archidocNoteId}`,
      );
      return res.status(200).json({
        success: true,
        localId,
        archidocNoteId,
      } satisfies NoteSyncSuccessResponse);
    } catch (error) {
      const { status, message } = formatServerError(error, "Note Sync");
      const responseStatus = status === 503 || status === 504 ? status : 502;
      return res.status(responseStatus).json({
        success: false,
        error: message,
        localId,
      } satisfies NoteSyncErrorResponse);
    }
  },
);
