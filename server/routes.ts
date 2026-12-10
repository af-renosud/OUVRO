import type { Express } from "express";
import { createServer, type Server } from "node:http";
import { aiRouter } from "./routes/ai";
import { archidocRouter } from "./routes/archidoc";
import { syncRouter } from "./routes/sync";
import { dqeRouter } from "./routes/dqe";
import { snagsRouter, createSnagsRouter } from "./routes/snags";
import { siteRemindersRouter } from "./routes/site-reminders";
import { contractorsRouter } from "./routes/contractors";
import { uploadsRouter, createUploadsRouter } from "./routes/uploads";
import {
  authorizeNormalWrite,
  requiresNormalWrite,
} from "./oauth/normal-write-runtime";
import {
  normalWritesEnabled,
  NORMAL_WRITE_ROUTES,
} from "./oauth/normal-write-policy";
import { voiceRouter } from "./routes/voice";
import { notesRouter } from "./routes/notes";
import { planChangesRouter } from "./routes/plan-changes";
import { projectFilesRouter } from "./routes/project-files";
import { oauthRouter } from "./oauth/router";
import { ffRouter } from "./routes/ff";
import { pvItemsRouter } from "./routes/pv-items";
import { projectRoomsKeyRouter } from "./routes/project-rooms-key";
import {
  pilotBoundaryEnabled,
  pilotLegacyBoundary,
} from "./oauth/pilot-boundary";
import { devCaptureRouter } from "./oauth/dev-capture";
import { createDevRoomPageRouter } from "./oauth/dev-room-page";
import { createPilotPageRouter } from "./oauth/pilot-page";
import { retiredCaptureApi } from "./oauth/retired-capture";
import { createNormalVoiceRouter } from "./oauth/normal-voice";
import { createSignoffsRouter } from "./routes/signoffs";

export async function registerRoutes(app: Express): Promise<Server> {
  app.use(createDevRoomPageRouter());
  app.use(createPilotPageRouter());
  app.get("/api/health", (_req, res) => {
    // The production web bundle uses this signal to avoid independently
    // contacting ARCHIDOC's project endpoints during the pilot.
    res.set({
      "X-Ouvro-Pilot-Boundary":
        pilotBoundaryEnabled() || normalWritesEnabled() ? "true" : "false",
      "Cache-Control": "no-store",
    });
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  });

  // Must precede legacy integration middleware; disabled auth never needs its config.
  app.use("/api", oauthRouter);
  app.use("/api", retiredCaptureApi);
  // This feature has its own fail-closed architect/project authorizer.
  app.use("/api", createSignoffsRouter());
  const normalSnags = createSnagsRouter({
    authorizeWrite: authorizeNormalWrite,
  });
  const normalUploads = createUploadsRouter({
    authorizeWrite: authorizeNormalWrite,
  });
  const normalVoice = createNormalVoiceRouter({
    authorize: authorizeNormalWrite,
    transcribe: aiRouter,
    interpret: voiceRouter,
  });
  app.use("/api", (req, res, next) => {
    if (!requiresNormalWrite(req)) return next();
    return normalVoice(req, res, next);
  });
  // Narrow authenticated route selection, not removal of the legacy boundary.
  app.use("/api", (req, res, next) => {
    if (
      !requiresNormalWrite(req) ||
      req.method !== "POST" ||
      !NORMAL_WRITE_ROUTES.has(req.path)
    )
      return next();
    if (req.path === "/snags/submit") return normalSnags(req, res, next);
    if (req.path === "/uploads/request-url")
      return normalUploads(req, res, next);
    if (req.path === "/archidoc/upload-url")
      return archidocRouter(req, res, next);
    next();
  });
  app.use("/api", pilotLegacyBoundary);
  app.use("/api", ffRouter);
  app.use("/api", pvItemsRouter);
  app.use("/api", devCaptureRouter);
  app.use("/api", aiRouter);
  app.use("/api", archidocRouter);
  app.use("/api", syncRouter);
  app.use("/api", dqeRouter);
  app.use("/api", snagsRouter);
  app.use("/api", siteRemindersRouter);
  app.use("/api", uploadsRouter);
  app.use("/api", contractorsRouter);
  app.use("/api", projectRoomsKeyRouter);
  app.use("/api", voiceRouter);
  app.use("/api", notesRouter);
  app.use("/api", planChangesRouter);
  app.use("/api", projectFilesRouter);

  const httpServer = createServer(app);
  return httpServer;
}
