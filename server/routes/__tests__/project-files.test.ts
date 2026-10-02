/**
 * Integration tests for the Project Files BFF proxy (Plans/Docs/Fichiers).
 * Covers live forwarding, auth-guard failure, param validation, and explicit
 * error mapping (no silent empty lists).
 *
 * Run: npx tsx --test server/routes/__tests__/project-files.test.ts
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import {
  createProjectFilesRouter,
  type ProjectFilesRouterDeps,
} from "../project-files.ts";
import type { Request, Response, NextFunction } from "express";

function buildApp(deps: ProjectFilesRouterDeps) {
  const app = express();
  app.use(express.json());
  app.use("/api", createProjectFilesRouter(deps));
  return app;
}

async function withServer(
  deps: ProjectFilesRouterDeps,
  fn: (port: number) => Promise<void>,
) {
  const server = http.createServer(buildApp(deps));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  try {
    await fn(port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const okValidate = (_req: Request, res: Response, next: NextFunction) => {
  res.locals.archidocApiUrl = "https://archidoc.test";
  next();
};

describe("Project Files BFF — list", () => {
  it("forwards the ARCHIDOC file list with projectId and category", async () => {
    const wire = {
      files: [
        {
          object_id: "obj-1",
          object_name: "plan.pdf",
          original_name: "Plan R+1.pdf",
          content_type: "application/pdf",
          size: 1234,
          project_id: "p1",
          category: "plans",
          uploaded_at: "2026-08-01T10:00:00.000Z",
        },
      ],
    };
    let calledWith: unknown[] = [];
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async (url, projectId, category) => {
          calledWith = [url, projectId, category];
          return { data: wire };
        },
      },
      async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files?projectId=p1&category=plans`,
        );
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), wire);
        assert.deepEqual(calledWith, ["https://archidoc.test", "p1", "plans"]);
      },
    );
  });

  it("400s when projectId is missing", async () => {
    await withServer({ validateArchidocUrl: okValidate }, async (port) => {
      const res = await fetch(`http://localhost:${port}/api/project-files`);
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string };
      assert.match(body.error, /projectId/);
    });
  });

  it("surfaces upstream errors explicitly — never a silent empty list", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => ({
          error: "Impossible de charger les fichiers du projet",
          status: 502,
        }),
      },
      async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files?projectId=p1`,
        );
        assert.equal(res.status, 502);
        const body = (await res.json()) as { error: string };
        assert.match(body.error, /Impossible de charger/);
      },
    );
  });

  it("503s when the ARCHIDOC URL is not configured", async () => {
    const noUrlValidate = (
      _req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
      res.status(503).json({
        success: false,
        error: "ARCHIDOC API URL not configured. Service unavailable.",
      });
    };
    await withServer({ validateArchidocUrl: noUrlValidate }, async (port) => {
      const res = await fetch(
        `http://localhost:${port}/api/project-files?projectId=p1`,
      );
      assert.equal(res.status, 503);
    });
  });

  it("maps thrown upstream failures through formatServerError", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => {
          throw new Error(
            "ARCHIDOC request timed out after 15s: https://archidoc.test",
          );
        },
      },
      async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files?projectId=p1`,
        );
        assert.equal(res.status, 504);
      },
    );
  });
});

describe("Project Files BFF — default live path (no injected deps)", () => {
  it("sends Bearer OUVRO_API_KEY upstream", async () => {
    const seen: { auth?: string; url?: string } = {};
    const upstream = http.createServer((req, res) => {
      seen.auth = req.headers.authorization;
      seen.url = req.url ?? "";
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ files: [] }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, resolve));
    const upstreamPort = (upstream.address() as { port: number }).port;
    const prevKey = process.env.OUVRO_API_KEY;
    process.env.OUVRO_API_KEY = "test-key-123";
    const validate = (_req: Request, res: Response, next: NextFunction) => {
      res.locals.archidocApiUrl = `http://localhost:${upstreamPort}`;
      next();
    };
    try {
      await withServer({ validateArchidocUrl: validate }, async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files?projectId=p1&category=docs`,
        );
        assert.equal(res.status, 200);
        assert.equal(seen.auth, "Bearer test-key-123");
        assert.equal(seen.url, "/api/archive/files?projectId=p1&category=docs");
      });
    } finally {
      if (prevKey === undefined) delete process.env.OUVRO_API_KEY;
      else process.env.OUVRO_API_KEY = prevKey;
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it("fails closed with 500 and makes no upstream call when OUVRO_API_KEY is missing", async () => {
    let upstreamCalls = 0;
    const upstream = http.createServer((_req, res) => {
      upstreamCalls += 1;
      res.end("{}");
    });
    await new Promise<void>((resolve) => upstream.listen(0, resolve));
    const upstreamPort = (upstream.address() as { port: number }).port;
    const prevKey = process.env.OUVRO_API_KEY;
    delete process.env.OUVRO_API_KEY;
    const validate = (_req: Request, res: Response, next: NextFunction) => {
      res.locals.archidocApiUrl = `http://localhost:${upstreamPort}`;
      next();
    };
    try {
      await withServer({ validateArchidocUrl: validate }, async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files?projectId=p1`,
        );
        assert.equal(res.status, 500);
        const body = (await res.json()) as { error: string };
        assert.match(body.error, /OUVRO_API_KEY/);
        assert.equal(upstreamCalls, 0);
      });
    } finally {
      if (prevKey !== undefined) process.env.OUVRO_API_KEY = prevKey;
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });
});

describe("Project Files BFF — download URL", () => {
  it("forwards the fresh signed URL response", async () => {
    const wire = { file: { freshUrl: "https://signed.example/abc" } };
    let calledObjectId = "";
    await withServer(
      {
        validateArchidocUrl: okValidate,
        downloadUrlLive: async (_url, objectId) => {
          calledObjectId = objectId;
          return { data: wire };
        },
      },
      async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files/obj-42/download-url`,
        );
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), wire);
        assert.equal(calledObjectId, "obj-42");
      },
    );
  });

  it("propagates upstream 404 as file-not-found", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        downloadUrlLive: async () => ({
          error: "Fichier introuvable",
          status: 404,
        }),
      },
      async (port) => {
        const res = await fetch(
          `http://localhost:${port}/api/project-files/missing/download-url`,
        );
        assert.equal(res.status, 404);
        const body = (await res.json()) as { error: string };
        assert.match(body.error, /introuvable/);
      },
    );
  });
});
