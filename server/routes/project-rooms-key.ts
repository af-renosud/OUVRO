import { Router, type Request, type Response } from "express";
import { parseProjectRooms } from "../../shared/project-rooms";
import {
  archidocAuthHeaders,
  archidocFetch,
  requireArchidocUrl,
} from "./archidoc-helpers";

/**
 * Key-based room list: OUVRO loads a project's rooms in the background with
 * the same integration key used for sending, no per-user sign-in.
 *
 * Requires ARCHIDOC to accept the key alone on
 * GET /api/ouvro/projects/:projectId/rooms. Until it does, ARCHIDOC answers
 * 401 SESSION_REQUIRED and this route returns 503 ROOM_KEY_ACCESS_NOT_ENABLED
 * so the app can fall back to the per-user sign-in.
 */
export type RoomsUpstream = (
  url: string,
  headers: Record<string, string>,
) => Promise<globalThis.Response>;

const PROJECT_ID = /^[A-Za-z0-9_-]{1,200}$/;

export function createProjectRoomsKeyRouter(
  upstream: RoomsUpstream = (url, headers) =>
    archidocFetch(url, { method: "GET", headers }),
): Router {
  const router = Router();
  router.get(
    "/project-rooms/key",
    requireArchidocUrl,
    async (req: Request, res: Response) => {
      res.set("Cache-Control", "no-store");
      const projectId = req.query.projectId;
      if (typeof projectId !== "string" || !PROJECT_ID.test(projectId))
        return res.status(400).json({ error: "INVALID_PROJECT_ID" });
      const headers = archidocAuthHeaders("ProjectRoomsKey");
      if (!headers)
        return res.status(500).json({ error: "INTEGRATION_KEY_MISSING" });
      const base: string = res.locals.archidocApiUrl;
      let response: globalThis.Response;
      try {
        response = await upstream(
          `${base}/api/ouvro/projects/${encodeURIComponent(projectId)}/rooms`,
          headers,
        );
      } catch (error) {
        console.error("[ProjectRoomsKey] ARCHIDOC unreachable:", String(error));
        return res.status(504).json({ error: "ARCHIDOC_UNREACHABLE" });
      }
      const body = await response.json().catch(() => undefined);
      if (response.status === 401) {
        console.warn(
          "[ProjectRoomsKey] ARCHIDOC refused key-only room read (401) — sign-in fallback",
        );
        return res.status(503).json({ error: "ROOM_KEY_ACCESS_NOT_ENABLED" });
      }
      if (!response.ok) {
        console.error(
          `[ProjectRoomsKey] ARCHIDOC room list error (${response.status})`,
        );
        return res
          .status(
            response.status === 403 || response.status === 404
              ? response.status
              : 502,
          )
          .json({ error: "ROOM_LIST_FAILED" });
      }
      try {
        return res.json({
          projectId,
          rooms: parseProjectRooms(body, projectId),
        });
      } catch {
        console.error("[ProjectRoomsKey] invalid ARCHIDOC room response");
        return res.status(502).json({ error: "INVALID_ROOM_REFERENCES" });
      }
    },
  );
  return router;
}

export const projectRoomsKeyRouter = createProjectRoomsKeyRouter();
