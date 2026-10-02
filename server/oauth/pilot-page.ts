import { Router } from "express";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Public entry point only; authorization and policy are enforced by the pilot API. */
export function createPilotPageRouter() {
  const router = Router();
  router.get("/archidoc-pilot", (_req, res) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res
      .type("html")
      .send(
        readFileSync(
          resolve(process.cwd(), "server/templates/archidoc-pilot.html"),
          "utf8",
        ),
      );
  });
  return router;
}
