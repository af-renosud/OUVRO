import { Router } from "express";

/** Tombstones only. Never execute old draft code or touch browser storage. */
export function createCapturePageRouter(_env = process.env) {
  const router = Router();
  router.use(["/capture-pilot", "/photo-capture"], (_req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    res.status(410).type("text/plain").send(
      "CAPTURE_PILOT_RETIRED — Use the normal OUVRO app. Retained drafts have not been sent, migrated or deleted.",
    );
  });
  return router;
}
