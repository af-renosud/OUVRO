import { Router } from "express";
import { archidocAuthHeaders, requireArchidocUrl } from "./archidoc-helpers";

/** Only the configured ARCHIDOC origin receives the integration credential.
 * File bytes are not fetched here: the client receives a temporary URL, so
 * external file references cannot turn this endpoint into an SSRF proxy.
 */
export function createFfRouter(transport: typeof fetch = fetch) {
  const router = Router();
  const segment = (value: unknown): value is string =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 500 &&
    value !== "." &&
    value !== ".." &&
    !/[\x00-\x20/\\?#]/.test(value);

  async function read(base: string, path: string) {
    const headers = archidocAuthHeaders("F&F");
    if (!headers)
      return { status: 503, body: { error: "FF_INTEGRATION_UNAVAILABLE" } };
    const response = await transport(`${base.replace(/\/$/, "")}${path}`, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const status = [401, 404, 422, 503].includes(response.status)
        ? response.status
        : 502;
      return {
        status,
        body: {
          error: body ? "FF_REQUEST_FAILED" : "FF_INTEGRATION_UNAVAILABLE",
        },
      };
    }
    return { status: 200, body };
  }

  router.get("/ff/:projectId", requireArchidocUrl, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { projectId } = req.params;
    if (!segment(projectId))
      return res.status(400).json({ error: "INVALID_PROJECT_ID" });
    try {
      const result = await read(
        res.locals.archidocApiUrl,
        `/api/ouvro/projects/${encodeURIComponent(projectId)}/ff`,
      );
      if (result.status !== 200)
        return res.status(result.status).json(result.body);
      const b = result.body;
      if (
        !b ||
        b.version !== 1 ||
        b.projectId !== projectId ||
        !Array.isArray(b.items) ||
        b.total !== b.items.length ||
        b.pagination !== null ||
        b.items.some(
          (item: any) =>
            !item ||
            !Number.isSafeInteger(item.id) ||
            item.projectId !== projectId ||
            !["FIXTURE", "COLOUR", "FINISH"].includes(item.itemCategory) ||
            !Array.isArray(item.files) ||
            !Array.isArray(item.rooms) ||
            !Array.isArray(item.options),
        )
      ) {
        return res.status(502).json({ error: "FF_INVALID_RESPONSE" });
      }
      return res.json(b);
    } catch {
      // Never log upstream bodies, file URLs, or credentials.
      return res.status(503).json({ error: "FF_INTEGRATION_UNAVAILABLE" });
    }
  });

  router.get(
    "/ff/:projectId/items/:itemId/files/:fileId",
    requireArchidocUrl,
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      const { projectId, itemId, fileId } = req.params;
      if (![projectId, itemId, fileId].every(segment) || !/^\d+$/.test(itemId))
        return res.status(400).json({ error: "INVALID_FILE_ID" });
      try {
        const result = await read(
          res.locals.archidocApiUrl,
          `/api/ouvro/projects/${encodeURIComponent(projectId)}/ff/${itemId}/files/${encodeURIComponent(fileId)}`,
        );
        if (result.status !== 200)
          return res.status(result.status).json(result.body);
        const b = result.body;
        let validUrl = false;
        if (b && typeof b.url === "string") {
          if (b.source === "inline") {
            validUrl =
              /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/.test(
                b.url,
              );
          } else if (["managed", "external"].includes(b.source)) {
            try {
              const url = new URL(b.url);
              validUrl =
                ["https:", "http:"].includes(url.protocol) &&
                !url.username &&
                !url.password;
            } catch {
              /* rejected */
            }
          }
        }
        if (!validUrl || b.id !== fileId || typeof b.name !== "string")
          return res.status(502).json({ error: "FF_INVALID_FILE_RESPONSE" });
        return res.json({
          id: b.id,
          name: b.name,
          source: b.source,
          url: b.url,
          expiresInSeconds: b.expiresInSeconds,
        });
      } catch {
        return res.status(503).json({ error: "FF_FILE_UNAVAILABLE" });
      }
    },
  );
  return router;
}

export const ffRouter = createFfRouter();
