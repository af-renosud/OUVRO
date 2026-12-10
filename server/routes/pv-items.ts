import { Router } from "express";
import { archidocAuthHeaders, requireArchidocUrl } from "./archidoc-helpers";
import {
  PV_ITEM_SCOPES,
  PV_ITEM_TYPES,
  isValidPvItemsBody,
  parsePvMediaLink,
} from "../../shared/pv-items";

/**
 * Read-only proxy for ARCHIDOC's réserves & défauts feed. The server-held
 * integration key is the only authority; nothing here writes upstream.
 * Media bytes are never fetched here: the client receives a short-lived link.
 * Never log upstream bodies, media URLs or the key.
 */
export function createPvItemsRouter(transport: typeof fetch = fetch) {
  const router = Router();
  const segment = (value: unknown): value is string =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 500 &&
    value !== "." &&
    value !== ".." &&
    !/[\x00-\x20/\\?#%]/.test(value);

  async function read(base: string, path: string) {
    const headers = archidocAuthHeaders("PV items");
    if (!headers)
      return { status: 503, body: { error: "PV_ITEMS_UNAVAILABLE" } };
    const response = await transport(`${base.replace(/\/$/, "")}${path}`, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const isJson = (response.headers.get("content-type") ?? "")
      .toLowerCase()
      .includes("json");
    const body = isJson ? await response.json().catch(() => null) : null;
    if (!response.ok) {
      if (response.status === 404)
        // An HTML "Cannot GET" page means the route is not deployed upstream;
        // a JSON 404 means the project or item is unknown.
        return {
          status: 404,
          body: {
            error: body ? "PV_ITEMS_NOT_FOUND" : "PV_ITEMS_NOT_DEPLOYED",
          },
        };
      if (response.status === 401)
        return { status: 401, body: { error: "PV_ITEMS_UNAUTHORIZED" } };
      return { status: 503, body: { error: "PV_ITEMS_UNAVAILABLE" } };
    }
    if (!body) return { status: 502, body: { error: "PV_ITEMS_INVALID" } };
    return { status: 200, body };
  }

  router.get("/pv-items/:projectId", requireArchidocUrl, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { projectId } = req.params;
    if (!segment(projectId))
      return res.status(400).json({ error: "INVALID_PROJECT_ID" });
    const { type, scope } = req.query;
    if (type !== undefined && !PV_ITEM_TYPES.includes(type as never))
      return res.status(400).json({ error: "INVALID_TYPE" });
    if (scope !== undefined && !PV_ITEM_SCOPES.includes(scope as never))
      return res.status(400).json({ error: "INVALID_SCOPE" });
    const query = new URLSearchParams();
    if (type) query.set("type", type as string);
    if (scope) query.set("scope", scope as string);
    const qs = query.toString();
    try {
      const result = await read(
        res.locals.archidocApiUrl,
        `/api/ouvro/projects/${encodeURIComponent(projectId)}/pv-items${qs ? `?${qs}` : ""}`,
      );
      if (result.status !== 200)
        return res.status(result.status).json(result.body);
      if (!isValidPvItemsBody(result.body, projectId))
        return res.status(502).json({ error: "PV_ITEMS_INVALID" });
      return res.json(result.body);
    } catch {
      return res.status(503).json({ error: "PV_ITEMS_UNAVAILABLE" });
    }
  });

  router.get(
    "/pv-items/:projectId/:itemId/media/:index",
    requireArchidocUrl,
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      const { projectId, itemId, index } = req.params;
      if (
        !segment(projectId) ||
        !/^\d{1,15}$/.test(itemId) ||
        !/^\d{1,4}$/.test(index)
      )
        return res.status(400).json({ error: "INVALID_MEDIA_ID" });
      try {
        const result = await read(
          res.locals.archidocApiUrl,
          `/api/ouvro/projects/${encodeURIComponent(projectId)}/pv-items/${itemId}/media/${index}`,
        );
        if (result.status !== 200)
          return res.status(result.status).json(result.body);
        const link = parsePvMediaLink(result.body);
        if (!link) return res.status(502).json({ error: "PV_ITEMS_INVALID" });
        return res.json({
          url: link.url,
          expires_in_seconds: link.expiresInSeconds,
        });
      } catch {
        return res.status(503).json({ error: "PV_ITEMS_UNAVAILABLE" });
      }
    },
  );
  return router;
}

export const pvItemsRouter = createPvItemsRouter();
