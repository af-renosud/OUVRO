import { Router, type RequestHandler } from "express";
import { OAuthError } from "./protocol";
import type { NormalWriteAuthorizer } from "./normal-write-auth";

/** AI processing is project-authorized, but never dispatches a queued record. */
export function createNormalVoiceRouter(options: {
  authorize: NormalWriteAuthorizer;
  transcribe: RequestHandler;
  interpret: RequestHandler;
}) {
  const router = Router();
  const authorize: RequestHandler = async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      await options.authorize(req);
      next();
    } catch (error) {
      if (error instanceof OAuthError)
        return res.status(error.status).json({ error: error.code });
      return res.status(503).json({ error: "AUTH_UNAVAILABLE" });
    }
  };
  router.post("/transcribe", authorize, options.transcribe);
  router.post("/voice/interpret", authorize, options.interpret);
  return router;
}
