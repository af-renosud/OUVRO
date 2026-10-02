import {
  Router,
  type Request,
  type Response as ExpressResponse,
} from "express";
import {
  requireArchidocUrl,
  archidocFetch,
  formatServerError,
} from "./archidoc-helpers";

/**
 * Project Files BFF proxy (Plans & Dessins, Docs, Fichiers, DQE fiches).
 *
 * ARCHIDOC's `/api/archive/files` endpoints are authenticated: the mobile
 * client has no ARCHIDOC session, so calling them directly from the phone
 * returns 401 ("Session expired" on prod). Both reads are proxied through
 * this BFF using the server-side OUVRO_API_KEY Bearer token — the key must
 * never reach the mobile client. Mirrors the contractors/site-reminders
 * proxies. No mock mode: file lists are real data or an explicit error.
 *
 * Verified live 2026-08-16: GET /api/archive/files?projectId=… → 200 JSON
 * with Bearer key, 401 without.
 */

const PROJECT_FILES_TIMEOUT_MS = 15_000;

function buildAuthHeaders(): Record<string, string> | null {
  const apiKey = process.env.OUVRO_API_KEY;
  if (!apiKey) return null;
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
}

export type ProjectFilesRouterDeps = {
  /** Proxies GET {archidocApiUrl}/api/archive/files?projectId=…[&category=…] */
  listLive?: (
    archidocApiUrl: string,
    projectId: string,
    category?: string,
  ) => Promise<{ data: unknown } | { error: string; status: number }>;
  /** Proxies GET {archidocApiUrl}/api/archive/files/:objectId */
  downloadUrlLive?: (
    archidocApiUrl: string,
    objectId: string,
  ) => Promise<{ data: unknown } | { error: string; status: number }>;
  validateArchidocUrl?: typeof requireArchidocUrl;
};

async function archidocGet(
  url: string,
  context: string,
): Promise<{ data: unknown } | { error: string; status: number }> {
  const headers = buildAuthHeaders();
  if (!headers) {
    return {
      error:
        "Server misconfigured: OUVRO_API_KEY is not set — refusing to forward unauthenticated request to ARCHIDOC",
      status: 500,
    };
  }
  const response = await archidocFetch(url, {
    method: "GET",
    headers,
    timeout: PROJECT_FILES_TIMEOUT_MS,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(
      `[${context}] ARCHIDOC error (${response.status}):`,
      text.slice(0, 500),
    );
    if (response.status === 404) {
      return { error: "Fichier introuvable", status: 404 };
    }
    return {
      error: "Impossible de charger les fichiers du projet",
      status: response.status,
    };
  }
  const data = (await response.json()) as unknown;
  return { data };
}

async function defaultListLive(
  archidocApiUrl: string,
  projectId: string,
  category?: string,
): Promise<{ data: unknown } | { error: string; status: number }> {
  let url = `${archidocApiUrl}/api/archive/files?projectId=${encodeURIComponent(projectId)}`;
  if (category) url += `&category=${encodeURIComponent(category)}`;
  return archidocGet(url, "ProjectFiles List");
}

async function defaultDownloadUrlLive(
  archidocApiUrl: string,
  objectId: string,
): Promise<{ data: unknown } | { error: string; status: number }> {
  return archidocGet(
    `${archidocApiUrl}/api/archive/files/${encodeURIComponent(objectId)}`,
    "ProjectFiles DownloadUrl",
  );
}

export function createProjectFilesRouter(
  deps: ProjectFilesRouterDeps = {},
): Router {
  const effectiveValidate = deps.validateArchidocUrl ?? requireArchidocUrl;
  const effectiveList = deps.listLive ?? defaultListLive;
  const effectiveDownloadUrl = deps.downloadUrlLive ?? defaultDownloadUrlLive;

  const router = Router();

  router.get(
    "/project-files",
    effectiveValidate,
    async (req: Request, res: ExpressResponse) => {
      const projectId =
        typeof req.query.projectId === "string" ? req.query.projectId : "";
      const category =
        typeof req.query.category === "string" ? req.query.category : undefined;
      if (!projectId) {
        return res
          .status(400)
          .json({ error: "Missing required parameter: projectId" });
      }
      try {
        const result = await effectiveList(
          res.locals.archidocApiUrl,
          projectId,
          category,
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error: unknown) {
        const { status, message } = formatServerError(
          error,
          "Project Files List",
        );
        return res.status(status).json({ error: message });
      }
    },
  );

  router.get(
    "/project-files/:objectId/download-url",
    effectiveValidate,
    async (req: Request, res: ExpressResponse) => {
      const { objectId } = req.params;
      if (!objectId) {
        return res
          .status(400)
          .json({ error: "Missing required parameter: objectId" });
      }
      try {
        const result = await effectiveDownloadUrl(
          res.locals.archidocApiUrl,
          objectId,
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.data);
      } catch (error: unknown) {
        const { status, message } = formatServerError(
          error,
          "Project Files DownloadUrl",
        );
        return res.status(status).json({ error: message });
      }
    },
  );

  return router;
}

export const projectFilesRouter = createProjectFilesRouter();
