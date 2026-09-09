import { Router, type Request, type Response as ExpressResponse } from "express";
import {
  archidocAuthHeaders,
  archidocFetch,
  formatServerError,
  requireArchidocUrl,
} from "./archidoc-helpers";

type ProjectRoomWire = { id: string; reference: string; name: string };

function configuredPath(projectId: string): string | null {
  const template = process.env.ARCHIDOC_ROOMS_PATH_TEMPLATE;
  if (!template || !template.includes("{projectId}")) return null;
  return template.replace("{projectId}", encodeURIComponent(projectId));
}

export const projectRoomsRouter = Router();

projectRoomsRouter.get(
  "/project-rooms",
  requireArchidocUrl,
  async (req: Request, res: ExpressResponse) => {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId.trim() : "";
    if (!projectId) return res.status(400).json({ error: "projectId is required" });
    const path = configuredPath(projectId);
    if (!path) {
      return res.status(501).json({
        error:
          "Le contrat des pièces ARCHIDOC n'est pas encore configuré. La liste sera disponible dès confirmation de l'endpoint.",
        code: "ROOM_CONTRACT_UNCONFIRMED",
      });
    }
    const headers = archidocAuthHeaders("Project Rooms");
    if (!headers) return res.status(500).json({ error: "Missing ARCHIDOC credentials" });
    try {
      const response = await archidocFetch(`${res.locals.archidocApiUrl}${path}`, {
        method: "GET",
        headers,
      });
      const body = (await response.json().catch(() => ({}))) as
        | { rooms?: ProjectRoomWire[] }
        | ProjectRoomWire[]
        | { error?: string };
      if (!response.ok) {
        return res
          .status(response.status)
          .json({ error: ("error" in body && body.error) || "Failed to load project rooms" });
      }
      const rooms = Array.isArray(body) ? body : "rooms" in body ? body.rooms : undefined;
      if (!Array.isArray(rooms)) {
        return res.status(502).json({ error: "Invalid ARCHIDOC room response" });
      }
      for (const room of rooms) {
        if (!room || typeof room.id !== "string" || typeof room.reference !== "string" || typeof room.name !== "string") {
          return res.status(502).json({ error: "Invalid ARCHIDOC room item" });
        }
      }
      return res.json({ rooms });
    } catch (error) {
      const formatted = formatServerError(error, "Project Rooms");
      return res.status(formatted.status).json({ error: formatted.message });
    }
  },
);