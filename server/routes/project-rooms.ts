import { Router, type Request, type Response as ExpressResponse } from "express";

export const projectRoomsRouter = Router();

projectRoomsRouter.get(
  "/project-rooms",
  async (req: Request, res: ExpressResponse) => {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId.trim() : "";
    if (!projectId) return res.status(400).json({ error: "projectId is required" });
    // A shared Bearer credential does not identify the requesting user to
    // ARCHIDOC. No OUVRO user session exists yet; never proxy request cookies.
    // Path configuration alone must not activate this privileged read.
    return res.status(503).json({
      error: "Authentification utilisateur ARCHIDOC indisponible pour les pièces.",
      code: "ROOM_AUTH_UNAVAILABLE",
    });
  },
);