import { Router } from "express";

/** Retain a non-dispatching tombstone for stale tabs and clients. */
export const captureRouter = Router();
captureRouter.use("/capture-pilot", (_req, res) => {
  res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
  res.status(410).json({ error: "CAPTURE_PILOT_RETIRED" });
});
