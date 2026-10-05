import { Router, static as serveStatic } from "express";
import { resolve } from "node:path";
import { capturePilotEnabled } from "./capture-policy";

export function createCapturePageRouter(env = process.env) {
  const router = Router();
  router.get("/", (req, res, next) => {
    res.vary("expo-platform");
    const platform = req.header("expo-platform");
    if (platform === "ios" || platform === "android") return next();
    if (!capturePilotEnabled(env)) return next();
    res.set("Cache-Control", "no-store").redirect(302, "/photo-capture");
  });
  router.use(["/capture-pilot", "/photo-capture"], (_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self' https:; worker-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    next();
  });
  router.get(["/capture-pilot", "/photo-capture"], (_req, res) =>
    res.sendFile(resolve("server/templates/capture-pilot/index.html")),
  );
  router.get("/capture-pilot/assets/heic2any.js", (_req, res) =>
    res.sendFile(resolve("node_modules/heic2any/dist/heic2any.min.js")),
  );
  router.use(
    "/capture-pilot/assets",
    serveStatic(resolve("server/templates/capture-pilot"), {
      index: false,
      etag: false,
      maxAge: 0,
    }),
  );
  return router;
}
