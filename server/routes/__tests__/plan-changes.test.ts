/**
 * POST /api/plan-changes/submit — validation, Bearer forwarding and the
 * ARCHIDOC response contract.
 *
 * Run: npx tsx --test server/routes/__tests__/plan-changes.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import type { Request, Response, NextFunction } from "express";
import {
  createPlanChangesRouter,
  type PlanChangesRouterDeps,
} from "../plan-changes.ts";
import type { PlanChangePayload } from "../../../shared/plan-change.ts";

const okValidate = (_req: Request, res: Response, next: NextFunction) => {
  res.locals.archidocApiUrl = "https://archidoc.test";
  next();
};

const BODY = {
  localId: "pc_1",
  projectId: "proj-1",
  title: "Cloison cuisine",
  media: [
    { objectPath: "/objects/a", fileName: "a.jpg", mimeType: "image/jpeg" },
    {
      objectPath: "/objects/v",
      fileName: "v.mov",
      mimeType: "video/quicktime",
    },
  ],
  room: "Cuisine",
  capturedAt: "2026-11-26T10:00:00.000Z",
  capturedBy: "OUVRO Field User",
};

async function post(
  reply: { status: number; body: string },
  body: unknown,
  extra: Partial<PlanChangesRouterDeps> = {},
) {
  const calls: {
    url: string;
    payload: PlanChangePayload;
    headers: Record<string, string>;
  }[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createPlanChangesRouter({
      validateArchidocUrl: okValidate,
      authHeaders: () => ({
        "Content-Type": "application/json",
        Authorization: "Bearer test-key",
      }),
      forward: async (url, payload, headers) => {
        calls.push({ url, payload, headers });
        return { status: reply.status, bodyText: reply.body };
      },
      ...extra,
    }),
  );
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  try {
    const res = await fetch(
      `http://localhost:${port}/api/plan-changes/submit`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return {
      status: res.status,
      data: (await res.json()) as Record<string, unknown>,
      calls,
    };
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe("plan-changes route", () => {
  it("forwards the payload with the server Bearer key and returns the reference", async () => {
    const r = await post(
      {
        status: 201,
        body: JSON.stringify({
          id: "x1",
          reference: "PC-0003",
          duplicate: false,
        }),
      },
      BODY,
    );
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, {
      success: true,
      localId: "pc_1",
      id: "x1",
      reference: "PC-0003",
      duplicate: false,
    });
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].headers.Authorization, "Bearer test-key");
    assert.deepEqual(r.calls[0].payload, BODY);
  });

  it("treats a 200 duplicate as success", async () => {
    const r = await post(
      {
        status: 200,
        body: JSON.stringify({ duplicate: true, reference: "PC-0003" }),
      },
      BODY,
    );
    assert.equal(r.status, 200);
    assert.equal(r.data.duplicate, true);
    assert.equal(r.data.reference, "PC-0003");
  });

  it("accepts text-only and photo-only captures but rejects empty ones", async () => {
    const ok = {
      status: 201,
      body: JSON.stringify({ id: "1", reference: "PC-1" }),
    };
    assert.equal(
      (await post(ok, { localId: "a", projectId: "p", description: "d" }))
        .status,
      200,
    );
    assert.equal(
      (
        await post(ok, {
          localId: "a",
          projectId: "p",
          media: [{ objectPath: "/o", mimeType: "video/mp4" }],
        })
      ).status,
      200,
    );
    const empty = await post(ok, { localId: "a", projectId: "p", media: [] });
    assert.equal(empty.status, 400);
    assert.equal(empty.data.code, "VALIDATION_FAILED");
    assert.equal(empty.calls.length, 0);
  });

  it("enforces photo type, photo count and text limits before forwarding", async () => {
    const ok = { status: 201, body: "{}" };
    const cases = [
      { ...BODY, media: [{ objectPath: "/o", mimeType: "image/gif" }] },
      { ...BODY, media: [{ objectPath: "/o", mimeType: "video/webm" }] },
      {
        ...BODY,
        media: Array.from({ length: 11 }, (_, i) => ({
          objectPath: `/o${i}`,
          mimeType: "image/png",
        })),
      },
      { ...BODY, title: "x".repeat(501) },
      { ...BODY, description: "x".repeat(30_001) },
      { ...BODY, localId: undefined },
      { ...BODY, capturedAt: "not a date" },
    ];
    for (const body of cases) {
      const r = await post(ok, body);
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
      assert.equal(r.calls.length, 0);
    }
  });

  it("maps ARCHIDOC errors to the documented contract", async () => {
    const v = await post(
      {
        status: 400,
        body: JSON.stringify({
          error: "VALIDATION_FAILED",
          message: "Titre trop long",
        }),
      },
      BODY,
    );
    assert.equal(v.status, 400);
    assert.equal(v.data.code, "VALIDATION_FAILED");
    assert.equal(v.data.error, "Titre trop long");

    const a = await post(
      { status: 401, body: JSON.stringify({ error: "Unauthorized" }) },
      BODY,
    );
    assert.equal(a.status, 401);

    const nf = await post(
      { status: 404, body: JSON.stringify({ error: "PROJECT_NOT_FOUND" }) },
      BODY,
    );
    assert.equal(nf.status, 404);
    assert.equal(nf.data.code, "PROJECT_NOT_FOUND");

    const photo = await post(
      {
        status: 422,
        body: JSON.stringify({
          error: "MEDIA_NOT_FOUND",
          message: "Media missing",
          objectPath: "/objects/v",
        }),
      },
      BODY,
    );
    assert.equal(photo.status, 422);
    assert.equal(photo.data.code, "MEDIA_NOT_FOUND");
    assert.deepEqual(photo.data.missingObjectPaths, ["/objects/v"]);

    const legacy = await post(
      {
        status: 422,
        body: JSON.stringify({ error: "PHOTO_NOT_FOUND", objectPath: "/x" }),
      },
      BODY,
    );
    assert.equal(legacy.data.code, "PHOTO_NOT_FOUND");
    assert.deepEqual(legacy.data.missingObjectPaths, ["/x"]);

    const big = await post(
      {
        status: 400,
        body: JSON.stringify({
          error: "VALIDATION_FAILED",
          message: "File v.mov is larger than 100 MB",
        }),
      },
      BODY,
    );
    assert.equal(big.status, 400);
    assert.equal(big.data.code, "FILE_TOO_LARGE");

    const down = await post({ status: 503, body: "" }, BODY);
    assert.equal(down.status, 503);
  });

  it("accepts legacy photos from older builds and forwards them as media", async () => {
    const photos = [
      { objectPath: "/objects/a", fileName: "a.jpg", mimeType: "image/jpeg" },
    ];
    const r = await post(
      { status: 201, body: JSON.stringify({ id: "1", reference: "PC-1" }) },
      { localId: "a", projectId: "p", photos },
    );
    assert.equal(r.status, 200);
    assert.deepEqual(r.calls[0].payload.media, photos);
    assert.equal(
      (r.calls[0].payload as Record<string, unknown>).photos,
      undefined,
    );
  });

  it("reports an undeployed ARCHIDOC route as waiting, not as a missing project", async () => {
    const r = await post(
      {
        status: 404,
        body: "<!DOCTYPE html><pre>Cannot POST /api/ouvro/plan-changes</pre>",
      },
      BODY,
    );
    assert.equal(r.status, 503);
    assert.equal(r.data.code, "ENDPOINT_NOT_LIVE");
  });

  it("refuses to forward without the server API key", async () => {
    const r = await post({ status: 201, body: "{}" }, BODY, {
      authHeaders: () => null,
    });
    assert.equal(r.status, 500);
    assert.equal(r.data.code, "MISSING_API_KEY");
    assert.equal(r.calls.length, 0);
  });
});
