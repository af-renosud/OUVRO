/**
 * Integration tests for the Contractors BFF proxy.
 * Covers mock-mode list and live-mode forwarding (auth guard + error mapping).
 *
 * Run: npx tsx --test server/routes/__tests__/contractors.test.ts
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import {
  createContractorsRouter,
  type ContractorsRouterDeps,
  type ContractorWire,
} from "../contractors.ts";
import type { Request, Response, NextFunction } from "express";

function buildApp(deps: ContractorsRouterDeps) {
  const app = express();
  app.use(express.json());
  app.use("/api", createContractorsRouter(deps));
  return app;
}

async function withServer(
  deps: ContractorsRouterDeps,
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

describe("Contractors BFF — mock mode (explicit)", () => {
  beforeEach(() => {
    process.env.CONTRACTORS_MODE = "mock";
  });

  afterEach(() => {
    delete process.env.CONTRACTORS_MODE;
  });

  it("ignores legacy mock setting and returns real data", async () => {
    const wire = [{ id: "real-1", name: "Real contractor" }];
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => ({ data: { contractors: wire } }),
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 200);
        const data = (await res.json()) as { contractors: ContractorWire[] };
        assert.deepEqual(data.contractors, wire);
        assert.equal(res.headers.get("cache-control"), "no-store");
      },
    );
  });
});

describe("Contractors BFF — auto mode (default, env unset)", () => {
  beforeEach(() => {
    delete process.env.CONTRACTORS_MODE;
  });

  it("forwards live ARCHIDOC data when the route exists", async () => {
    const wire: ContractorWire[] = [
      { id: "real-1", name: "Vraie Entreprise SARL", town: "Nîmes" },
    ];
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => ({ data: { contractors: wire } }),
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 200);
        const data = (await res.json()) as { contractors: ContractorWire[] };
        assert.deepEqual(data.contractors, wire);
      },
    );
  });

  it("returns an explicit error when ARCHIDOC returns 404, never samples", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => ({
          error: "Failed to load contractors",
          status: 404,
        }),
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 404);
        assert.deepEqual(await res.json(), {
          error: "Failed to load contractors",
        });
      },
    );
  });

  it("returns 503 (no mock fallback) when ARCHIDOC URL is not configured", async () => {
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
      const res = await fetch(`http://localhost:${port}/api/contractors`);
      assert.equal(res.status, 503);
    });
  });

  it("always invokes the ARCHIDOC URL guard including legacy mock mode", async () => {
    let guardCalls = 0;
    const countingValidate = (
      _req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      guardCalls += 1;
      res.locals.archidocApiUrl = "https://archidoc.test";
      next();
    };
    await withServer(
      {
        validateArchidocUrl: countingValidate,
        listLive: async () => ({ data: { contractors: [] } }),
      },
      async (port) => {
        await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(guardCalls, 1);
        process.env.CONTRACTORS_MODE = "mock";
        try {
          const res = await fetch(`http://localhost:${port}/api/contractors`);
          assert.equal(res.status, 200);
          assert.equal(guardCalls, 2);
        } finally {
          delete process.env.CONTRACTORS_MODE;
        }
      },
    );
  });

  it("surfaces non-404 upstream errors explicitly (no silent mock)", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => ({
          error: "Failed to load contractors",
          status: 502,
        }),
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 502);
        const data = (await res.json()) as { error: string };
        assert.equal(data.error, "Failed to load contractors");
      },
    );
  });
});

describe("Contractors BFF — live mode", () => {
  beforeEach(() => {
    process.env.CONTRACTORS_MODE = "live";
  });

  afterEach(() => {
    delete process.env.CONTRACTORS_MODE;
  });

  it("forwards the ARCHIDOC list result", async () => {
    const wire: ContractorWire[] = [
      { id: "c1", name: "Entreprise Alpha", town: "Nîmes" },
    ];
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async (url) => {
          assert.equal(url, "https://archidoc.test");
          return { data: { contractors: wire } };
        },
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 200);
        const data = (await res.json()) as { contractors: ContractorWire[] };
        assert.deepEqual(data.contractors, wire);
      },
    );
  });

  it("maps upstream errors to the same status with a JSON error body", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => ({
          error: "Failed to load contractors",
          status: 502,
        }),
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 502);
        const data = (await res.json()) as { error: string };
        assert.equal(data.error, "Failed to load contractors");
      },
    );
  });

  it("returns 503 when ARCHIDOC URL is not configured", async () => {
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
      const res = await fetch(`http://localhost:${port}/api/contractors`);
      assert.equal(res.status, 503);
    });
  });

  it("injects Authorization: Bearer OUVRO_API_KEY on the outbound ARCHIDOC request", async () => {
    const originalFetch = globalThis.fetch;
    const originalKey = process.env.OUVRO_API_KEY;
    process.env.OUVRO_API_KEY = "test-secret-key";
    let capturedUrl = "";
    let capturedAuth: string | null = null;
    let capturedContentType: string | null = null;
    globalThis.fetch = (async (
      input: string | URL | globalThis.Request,
      init?: RequestInit,
    ) => {
      const url = String(input);
      if (url.startsWith("http://localhost:")) {
        return originalFetch(input as never, init);
      }
      capturedUrl = url;
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("authorization");
      capturedContentType = headers.get("content-type");
      return new Response(JSON.stringify({ contractors: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      await withServer({ validateArchidocUrl: okValidate }, async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 200);
        assert.equal(
          capturedUrl,
          "https://archidoc.test/api/ouvro/contractors",
        );
        assert.equal(capturedAuth, "Bearer test-secret-key");
        assert.equal(capturedContentType, "application/json");
      });
    } finally {
      globalThis.fetch = originalFetch;
      if (originalKey === undefined) delete process.env.OUVRO_API_KEY;
      else process.env.OUVRO_API_KEY = originalKey;
    }
  });

  it("returns 500 and never forwards when OUVRO_API_KEY is missing", async () => {
    const originalFetch = globalThis.fetch;
    const originalKey = process.env.OUVRO_API_KEY;
    delete process.env.OUVRO_API_KEY;
    let outboundCalled = false;
    globalThis.fetch = (async (
      input: string | URL | globalThis.Request,
      init?: RequestInit,
    ) => {
      const url = String(input);
      if (url.startsWith("http://localhost:")) {
        return originalFetch(input as never, init);
      }
      outboundCalled = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      await withServer({ validateArchidocUrl: okValidate }, async (port) => {
        const res = await originalFetch(
          `http://localhost:${port}/api/contractors`,
        );
        assert.equal(res.status, 500);
        const data = (await res.json()) as { error: string };
        assert.match(data.error, /misconfigured/i);
        assert.match(data.error, /OUVRO_API_KEY/);
        assert.equal(outboundCalled, false);
      });
    } finally {
      globalThis.fetch = originalFetch;
      if (originalKey === undefined) delete process.env.OUVRO_API_KEY;
      else process.env.OUVRO_API_KEY = originalKey;
    }
  });

  it("surfaces a thrown listLive failure as a formatted 5xx", async () => {
    await withServer(
      {
        validateArchidocUrl: okValidate,
        listLive: async () => {
          throw new Error(
            "ARCHIDOC request timed out after 15s: https://archidoc.test/api/ouvro/contractors",
          );
        },
      },
      async (port) => {
        const res = await fetch(`http://localhost:${port}/api/contractors`);
        assert.equal(res.status, 504);
        const data = (await res.json()) as { error: string };
        assert.ok(data.error.length > 0);
      },
    );
  });
});
