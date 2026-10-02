import type { Express } from "express";
import { createServer, type Server } from "node:http";
import { aiRouter } from "./routes/ai";
import { archidocRouter } from "./routes/archidoc";
import { syncRouter } from "./routes/sync";
import { dqeRouter } from "./routes/dqe";
import { snagsRouter } from "./routes/snags";
import { siteRemindersRouter } from "./routes/site-reminders";
import { contractorsRouter } from "./routes/contractors";
import { uploadsRouter } from "./routes/uploads";
import { voiceRouter } from "./routes/voice";
import { notesRouter } from "./routes/notes";
import { projectFilesRouter } from "./routes/project-files";
import { oauthRouter } from "./oauth/router";
import {
  pilotBoundaryEnabled,
  pilotLegacyBoundary,
} from "./oauth/pilot-boundary";
import { devCaptureRouter } from "./oauth/dev-capture";
import { createDevRoomPageRouter } from "./oauth/dev-room-page";
import { createPilotPageRouter } from "./oauth/pilot-page";
import { captureRouter } from "./oauth/capture-router";

export async function registerRoutes(app: Express): Promise<Server> {
  app.use(createDevRoomPageRouter());
  app.use(createPilotPageRouter());
  app.get("/api/health", (_req, res) => {
    // The production web bundle uses this signal to avoid independently
    // contacting ARCHIDOC's project endpoints during the pilot.
    res.set({
      "X-Ouvro-Pilot-Boundary": pilotBoundaryEnabled() ? "true" : "false",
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
  app.use("/api", captureRouter);
  app.use("/api", pilotLegacyBoundary);
  app.use("/api", devCaptureRouter);
  app.use("/api", aiRouter);
  app.use("/api", archidocRouter);
  app.use("/api", syncRouter);
  app.use("/api", dqeRouter);
  app.use("/api", snagsRouter);
  app.use("/api", siteRemindersRouter);
  app.use("/api", uploadsRouter);
  app.use("/api", contractorsRouter);
  app.use("/api", voiceRouter);
  app.use("/api", notesRouter);
  app.use("/api", projectFilesRouter);

  const httpServer = createServer(app);
  return httpServer;
}
