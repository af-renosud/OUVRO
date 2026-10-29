import { Router, type RequestHandler } from "express";

export const CAPTURE_RETIRED = "CAPTURE_PILOT_RETIRED";
export const rejectRetiredCapture: RequestHandler = (_req, res) => {
  res.set({
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  res.status(410).json({ error: CAPTURE_RETIRED });
};

/** Stale clients may retain drafts. No storage access, migration or dispatch. */
export function createRetiredCapturePages() {
  const router = Router();
  router.use(["/capture-pilot", "/photo-capture"], (_req, res) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    res
      .status(410)
      .type("text/plain")
      .send(
        `${CAPTURE_RETIRED} — Use the normal OUVRO app. Retained drafts have not been sent, migrated or deleted.`,
      );
  });
  return router;
}

export const retiredCaptureApi = Router();
retiredCaptureApi.use("/capture-pilot", rejectRetiredCapture);
