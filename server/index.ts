import express from "express";
import type { Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import {
  createRetiredCapturePages,
  rejectRetiredCapture,
} from "./oauth/retired-capture";
import { pilotBoundaryEnabled } from "./oauth/pilot-boundary";
import { callbackDiagnostics } from "./oauth/lifecycle";
import {
  applyExpoStaticCacheHeaders,
  MANIFEST_CACHE_CONTROL,
  MANIFEST_VARY,
} from "./cache-headers";
import * as fs from "fs";
import * as path from "path";

const app = express();
const log = console.log;

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

function setupCors(app: express.Application) {
  app.use((req, res, next) => {
    const origins = new Set<string>();

    if (process.env.REPLIT_DEV_DOMAIN) {
      origins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
    }

    if (process.env.REPLIT_DOMAINS) {
      process.env.REPLIT_DOMAINS.split(",").forEach((d: string) => {
        origins.add(`https://${d.trim()}`);
      });
    }

    const origin = req.header("origin");

    if (origin && origins.has(origin)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, DELETE, OPTIONS",
      );
      res.header(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-CSRF-Token",
      );
      res.header("Access-Control-Allow-Credentials", "true");
    }

    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }

    next();
  });
}

function setupBodyParsing(app: express.Application) {
  // Reject retired endpoints before parsing stale/signed payloads.
  app.use("/api/capture-pilot", rejectRetiredCapture);
  app.all("/api/auth/archidoc/capture/start", rejectRetiredCapture);
  app.use(
    "/api/auth/archidoc",
    express.json({
      limit: "4kb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(
    express.json({
      limit: "100mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.use(express.urlencoded({ extended: false, limit: "100mb" }));
}

function setupRequestLogging(app: express.Application) {
  app.use((req, res, next) => {
    const start = Date.now();
    const path = req.path;
    // Pilot denies legacy requests regardless of path or query. Neither their
    // path (which may contain credentials) nor their response is logged.
    const sensitive =
      (pilotBoundaryEnabled() && path.startsWith("/api")) ||
      path.startsWith("/api/auth/archidoc") ||
      path.startsWith("/api/capture-pilot") ||
      path.startsWith("/api/ff/") ||
      path.startsWith("/api/pv-items/") ||
      path.startsWith("/api/signoffs/") ||
      path === "/api/project-rooms";
    let capturedJsonResponse: Record<string, unknown> | undefined = undefined;

    const originalResJson = res.json;
    res.json = function (bodyJson, ...args) {
      if (!sensitive) capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };

    res.on("finish", () => {
      if (!path.startsWith("/api")) return;

      const duration = Date.now() - start;

      let logLine = `${req.method} ${sensitive ? "[delegated-auth]" : path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    });

    next();
  });
}

function getAppName(): string {
  try {
    const appJsonPath = path.resolve(process.cwd(), "app.json");
    const appJsonContent = fs.readFileSync(appJsonPath, "utf-8");
    const appJson = JSON.parse(appJsonContent);
    return appJson.expo?.name || "App Landing Page";
  } catch {
    return "App Landing Page";
  }
}

function serveExpoManifest(platform: string, res: Response) {
  const manifestPath = path.resolve(
    process.cwd(),
    "static-build",
    platform,
    "manifest.json",
  );

  if (!fs.existsSync(manifestPath)) {
    return res
      .status(404)
      .json({ error: `Manifest not found for platform: ${platform}` });
  }

  res.setHeader("expo-protocol-version", "1");
  res.setHeader("expo-sfv-version", "0");
  res.setHeader("content-type", "application/json");
  // Allow Expo Go's HTTP cache to reuse the manifest on cold launch when the
  // device has poor or no signal. The bundle URL inside the manifest is
  // content-addressed by build timestamp, so a stale manifest is always safe:
  // it points at an immutable bundle that the device may already have cached.
  // 5 min fresh window + 30 day stale-while-revalidate keeps cold launches
  // network-free in the field while still picking up new builds quickly when
  // signal returns.
  res.setHeader("Cache-Control", MANIFEST_CACHE_CONTROL);
  // The same URL serves a different payload per platform (selected by the
  // `expo-platform` request header) and a different payload to non-Expo
  // browsers (selected by `Accept`). Without `Vary`, an intermediate cache
  // could legally hand an iOS manifest to an Android device or the landing
  // page to Expo Go.
  res.setHeader("Vary", MANIFEST_VARY);

  const manifest = fs.readFileSync(manifestPath, "utf-8");
  res.send(manifest);
}

function serveLandingPage({
  req,
  res,
  landingPageTemplate,
  appName,
}: {
  req: Request;
  res: Response;
  landingPageTemplate: string;
  appName: string;
}) {
  const forwardedProto = req.header("x-forwarded-proto");
  const protocol = forwardedProto || req.protocol || "https";
  const forwardedHost = req.header("x-forwarded-host");
  const host = forwardedHost || req.get("host");
  const baseUrl = `${protocol}://${host}`;
  const expsUrl = `${host}`;

  log(`baseUrl`, baseUrl);
  log(`expsUrl`, expsUrl);

  const html = landingPageTemplate
    .replace(/BASE_URL_PLACEHOLDER/g, baseUrl)
    .replace(/EXPS_URL_PLACEHOLDER/g, expsUrl)
    .replace(/APP_NAME_PLACEHOLDER/g, appName);

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  // Make the bookmarked landing page survive poor signal: 5 min fresh window
  // plus a 30 day stale-while-revalidate window so opening the page on a weak
  // connection renders instantly from the browser cache while a fresh copy is
  // fetched in the background.
  res.setHeader(
    "Cache-Control",
    "public, max-age=300, stale-while-revalidate=2592000",
  );
  // The same `/` URL also serves the Expo manifest when an `expo-platform`
  // header is present (see serveExpoManifest). Without `Vary`, a shared
  // intermediate cache could substitute this HTML for an Expo Go manifest
  // request and break cold launch.
  res.setHeader("Vary", "expo-platform, Accept");
  res.status(200).send(html);
}

function configureExpoAndLanding(app: express.Application) {
  const templatePath = path.resolve(
    process.cwd(),
    "server",
    "templates",
    "landing-page.html",
  );
  const landingPageTemplate = fs.readFileSync(templatePath, "utf-8");
  const appName = getAppName();

  log("Serving static Expo files with dynamic manifest routing");

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith("/api")) {
      return next();
    }

    if (req.path !== "/" && req.path !== "/manifest") {
      return next();
    }

    const platform = req.header("expo-platform");
    if (platform && (platform === "ios" || platform === "android")) {
      return serveExpoManifest(platform, res);
    }

    if (req.path === "/") {
      return serveLandingPage({
        req,
        res,
        landingPageTemplate,
        appName,
      });
    }

    next();
  });

  app.get("/sw.js", (_req, res) => {
    const swPath = path.resolve(process.cwd(), "server", "templates", "sw.js");
    if (fs.existsSync(swPath)) {
      res.setHeader("Content-Type", "application/javascript");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(swPath);
    } else {
      res.status(404).send("Not found");
    }
  });

  app.use(
    "/assets",
    express.static(path.resolve(process.cwd(), "assets"), {
      maxAge: "365d",
      immutable: true,
    }),
  );

  app.use(
    express.static(path.resolve(process.cwd(), "static-build"), {
      // Cache contract enforced and unit-tested in
      // server/__tests__/cache-headers.test.ts. Content-addressed Expo bundle
      // paths (/<timestamp>/_expo/static/js/<platform>/bundle.js plus the
      // hashed assets under that tree) MUST be served as immutable so Expo Go
      // never re-downloads them on cold launch over poor signal.
      setHeaders: applyExpoStaticCacheHeaders,
    }),
  );

  log("Expo routing: Checking expo-platform header on / and /manifest");
}

function setupErrorHandler(app: express.Application) {
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (
      _req.path.startsWith("/api/auth/archidoc") ||
      _req.path.startsWith("/api/capture-pilot") ||
      _req.path === "/api/project-rooms"
    ) {
      // Parser errors can contain raw body excerpts. Never log or echo them.
      const status = (err as { status?: number }).status === 413 ? 413 : 400;
      res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
      if (!res.headersSent)
        res.status(status).json({ error: "invalid_request" });
      return;
    }
    const error = err as {
      status?: number;
      statusCode?: number;
      message?: string;
    };

    const status = error.status || error.statusCode || 500;
    const message = error.message || "Internal Server Error";

    console.error(`[ErrorHandler] ${status}: ${message}`, err);

    if (!res.headersSent) {
      res.status(status).json({ message });
    }
  });
}

function validateRequiredEnv() {
  if (process.env.NODE_ENV === "production" && !process.env.OUVRO_API_KEY) {
    // Names and presence only — never values — to tell a single missing
    // secret apart from a deployment that received no secrets at all.
    const presence = Object.entries({
      OUVRO_API_KEY: process.env.OUVRO_API_KEY,
      SESSION_SECRET: process.env.SESSION_SECRET,
      ARCHIDOC_OAUTH_CLIENT_SECRET: process.env.ARCHIDOC_OAUTH_CLIENT_SECRET,
      ARCHIDOC_OAUTH_ENCRYPTION_KEY: process.env.ARCHIDOC_OAUTH_ENCRYPTION_KEY,
      AI_INTEGRATIONS_GEMINI_API_KEY:
        process.env.AI_INTEGRATIONS_GEMINI_API_KEY,
      ARCHIDOC_API_URL: process.env.ARCHIDOC_API_URL,
    })
      .map(([name, value]) => {
        const state =
          value === undefined ? "absent" : value.trim() ? "set" : "empty";
        return `${name}=${state}`;
      })
      .join(" ");
    console.error(`[Startup] secret presence: ${presence}`);
    throw new Error(
      "OUVRO_API_KEY is required in production — refusing to start. " +
        "Set OUVRO_API_KEY so requests forwarded to Archidoc are authenticated.",
    );
  }
}

(async () => {
  validateRequiredEnv();
  app.use(callbackDiagnostics());
  setupCors(app);
  setupBodyParsing(app);
  setupRequestLogging(app);

  // Health check endpoint for Replit workflow
  app.get("/status", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.use(createRetiredCapturePages());
  configureExpoAndLanding(app);

  const server = await registerRoutes(app);

  setupErrorHandler(app);

  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`express server serving on port ${port}`);
    },
  );
})().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
