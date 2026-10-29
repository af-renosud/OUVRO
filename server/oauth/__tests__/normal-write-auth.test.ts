import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createNormalWriteAuthorizer } from "../normal-write-auth";
import {
  normalConsentEnabled,
  normalWritesEnabled,
} from "../normal-write-policy";
import { createUploadsRouter } from "../../routes/uploads";
import { createSnagsRouter } from "../../routes/snags";
import { AUDIENCE, ISSUER as ORIGIN, type Config } from "../protocol";
import { CAPTURE_SCOPE } from "../scope-policy";
import type { Session, SessionStore } from "../store";
import { discoveryPaths } from "../../../shared/archidoc-oauth-profile";

test("consent-only gate never permits an upload or submission", async () => {
  const env = { ARCHIDOC_NORMAL_CONSENT_ENABLED: "true" };
  assert.equal(normalConsentEnabled(env), true);
  assert.equal(normalWritesEnabled(env), false);
  const authorize = createNormalWriteAuthorizer({
    ready: () => normalWritesEnabled(env),
    config: () => {
      throw new Error("must not access credentials");
    },
    transport: async () => {
      throw new Error("must not call upstream");
    },
  });
  for (const path of [
    "/uploads/request-url",
    "/snags/submit",
    "/archidoc/upload-url",
  ]) {
    await assert.rejects(
      authorize({ path } as express.Request),
      (error: any) =>
        error.code === "NORMAL_WRITES_NOT_READY" && error.status === 503,
    );
  }
});

test("prepared normal routes use delegated credentials without activating production", async (t) => {
  const config: Config = {
    secret: "fixture-secret",
    key: Buffer.alloc(32),
    databaseUrl: "unused",
    integrationKey: "fixture-integration",
    profile: "production",
    // Deliberately different: normal writes must not inherit pilot allowlists.
    pilot: {
      enabled: true,
      subject: "old-test-user",
      projectId: "old-test-project",
      fingerprint: "fixture",
    },
  };
  let ready = false;
  let identity = {
    active: true,
    sub: "fixture-user",
    client_id: "ouvro-expo-go",
    aud: AUDIENCE,
    scope: CAPTURE_SCOPE,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 600,
    project_ids: ["p"],
  };
  let denial = false;
  let legacyCalls = 0;
  let upstreamCalls = 0;
  const writes: {
    path: string;
    body: Record<string, unknown>;
    headers: Headers;
  }[] = [];
  const session: Session = {
    profile: "production",
    credential: "b".repeat(43),
    csrf: "fixture-csrf",
    expires: Date.now() + 600_000,
    grants: {
      p: {
        access: "fixture-access",
        refresh: "fixture-refresh",
        subject: "fixture-user",
        expires: Date.now() + 600_000,
        scope: CAPTURE_SCOPE,
        normalWriteConsent: true,
      },
    },
  };
  const store: SessionStore = {
    lock: async (_id, work) =>
      work({
        load: async () => session,
        save: async () => {
          throw new Error("must not mutate session");
        },
        remove: async () => {
          throw new Error("must not delete session");
        },
        rotate: async () => {
          throw new Error("must not rotate session");
        },
      }),
  };
  const authorizeWrite = createNormalWriteAuthorizer({
    ready: () => ready,
    config: () => config,
    store,
    transport: async (url, init) => {
      upstreamCalls++;
      const path = new URL(url).pathname;
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (path.includes(".well-known"))
        return json({
          issuer: ORIGIN,
          ...Object.fromEntries(
            Object.entries(discoveryPaths).map(([key, value]) => [
              key,
              ORIGIN + value,
            ]),
          ),
        });
      if (path === "/oauth/introspect") return json(identity);
      assert.ok(
        ["/api/uploads/request-url", "/api/ouvro/snags"].includes(path),
      );
      assert.equal(init.redirect, "error");
      writes.push({
        path,
        body: JSON.parse(init.body as string),
        headers: new Headers(init.headers),
      });
      if (denial) return json({ error: "PROJECT_FORBIDDEN" }, 403);
      return path === "/api/uploads/request-url"
        ? json({
            uploadURL: "https://storage.invalid/fixture",
            objectPath: "fixture/photo.jpg",
          })
        : json({ id: "fixture-snag", duplicate: true });
    },
  });
  const validateArchidocUrl = (
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.archidocApiUrl = ORIGIN;
    next();
  };
  const legacy = async () => {
    legacyCalls++;
    return { data: {} };
  };
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createUploadsRouter({
      authorizeWrite,
      validateArchidocUrl,
      forwardUploadUrl: legacy,
    }),
  );
  app.use(
    "/api",
    createSnagsRouter({
      authorizeWrite,
      validateArchidocUrl,
      forwardToArchidoc: legacy,
    }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const post = (
    path: string,
    body: object,
    headers = { Authorization: "Bearer fixture-access" } as Record<
      string,
      string
    >,
  ) =>
    fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OUVRO-Client-Version": "fixture-version",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const upload = {
    name: "photo.jpg",
    contentType: "image/jpeg",
    size: 20,
    projectId: "p",
  };
  const snag = {
    localId: "fixture-local",
    projectId: "p",
    type: "reserve",
    title: "Fixture",
    capturedAt: "2026-10-06T09:00:00Z",
    capturedBy: "forged-identity",
    roomSelection: { projectId: "p", reference: "RDC.01.Entrée" },
    location: "porte",
    media: [
      {
        type: "photo",
        objectPath: "fixture/photo.jpg",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
      },
    ],
  };
  try {
    await t.test(
      "readiness denied before contacting upstream, never legacy fallback",
      async () => {
        assert.equal((await post("/uploads/request-url", upload)).status, 503);
        assert.equal((await post("/snags/submit", snag)).status, 503);
        assert.equal(upstreamCalls, 0);
        ready = true;
      },
    );
    await t.test(
      "normal upload adds project and dual credentials without a pilot ticket",
      async () => {
        const response = await post("/uploads/request-url", upload);
        assert.equal(response.status, 200);
        const sent = writes.at(-1)!;
        assert.equal(
          sent.headers.get("authorization"),
          "Bearer fixture-access",
        );
        assert.equal(
          sent.headers.get("x-ouvro-api-key"),
          "fixture-integration",
        );
        assert.equal(
          sent.headers.get("x-ouvro-client-version"),
          "fixture-version",
        );
        assert.deepEqual(sent.body, upload);
        assert.equal("uploadTicket" in (await response.json()), false);
      },
    );
    await t.test(
      "both snag types preserve media/location and replace caller identity",
      async () => {
        for (const type of ["reserve", "defaut"]) {
          const response = await post("/snags/submit", {
            ...snag,
            type,
            capturedBy: undefined,
          });
          assert.equal(response.status, 200);
          const sent = writes.at(-1)!;
          assert.equal(sent.body.capturedBy, "fixture-user");
          assert.equal(sent.body.location, "RDC.01.Entrée — porte");
          assert.deepEqual(sent.body.media, snag.media);
          assert.equal(sent.body.type, type);
          assert.equal(sent.body.localId, snag.localId);
        }
        assert.equal((await post("/snags/submit", snag)).status, 200);
        assert.equal(writes.at(-1)!.body.capturedBy, "fixture-user");
      },
    );
    await t.test(
      "normal authorization does not depend on remaining pilot configuration",
      async () => {
        const pilot = config.pilot;
        delete config.pilot;
        try {
          assert.equal(
            (await post("/uploads/request-url", upload)).status,
            200,
          );
        } finally {
          config.pilot = pilot;
        }
      },
    );
    await t.test(
      "invalid identity or room-only consent cannot authorize writes",
      async () => {
        const valid = { ...identity };
        for (const patch of [
          { active: false },
          { exp: 1 },
          { aud: "wrong" },
          { project_ids: ["other"] },
          { client_id: "untrusted" },
          { scope: "ouvro:rooms:read" },
        ]) {
          identity = { ...valid, ...patch };
          const count = writes.length;
          const response = await post("/uploads/request-url", upload);
          assert.ok([401, 403].includes(response.status));
          assert.equal(writes.length, count);
        }
        identity = valid;
      },
    );
    await t.test(
      "upstream write/ownership denial is final, not integration-key fallback",
      async () => {
        denial = true;
        assert.equal((await post("/snags/submit", snag)).status, 403);
        assert.equal((await post("/uploads/request-url", upload)).status, 403);
        denial = false;
      },
    );
    await t.test(
      "missing project or credentials never reaches a write endpoint",
      async () => {
        const count = writes.length;
        assert.equal(
          (
            await post("/uploads/request-url", {
              ...upload,
              projectId: undefined,
            })
          ).status,
          400,
        );
        assert.equal(
          (await post("/uploads/request-url", upload, {})).status,
          401,
        );
        assert.equal(writes.length, count);
      },
    );
    await t.test(
      "browser writes require same-origin CSRF, fresh write consent and matching subject",
      async () => {
        identity.client_id = "ouvro-web";
        const headers = {
          Cookie: `__Host-ouvro=${"a".repeat(43)}.${session.credential}`,
          Origin: ORIGIN,
          "X-CSRF-Token": session.csrf,
        };
        // OAuth callback origin is OUVRO, not ARCHIDOC.
        const { oauthCallback } = await import(
          "../../../shared/archidoc-oauth-profile"
        );
        headers.Origin = new URL(oauthCallback("production")).origin;
        assert.equal(
          (await post("/uploads/request-url", upload, headers)).status,
          200,
        );
        assert.equal(
          (
            await post("/uploads/request-url", upload, {
              ...headers,
              "X-CSRF-Token": "wrong",
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await post("/uploads/request-url", upload, {
              ...headers,
              Origin: "https://untrusted.invalid",
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await post("/uploads/request-url", upload, {
              ...headers,
              Authorization: "Bearer fixture-access",
            })
          ).status,
          400,
        );
        const expires = session.expires;
        session.expires = 1;
        assert.equal(
          (await post("/uploads/request-url", upload, headers)).status,
          401,
        );
        session.expires = expires;
        session.grants.p.scope = "ouvro:rooms:read";
        assert.equal(
          (await post("/uploads/request-url", upload, headers)).status,
          403,
        );
        session.grants.p.scope = CAPTURE_SCOPE;
        session.grants.p.captureTestLocalId = "old-pilot";
        assert.equal(
          (await post("/uploads/request-url", upload, headers)).status,
          403,
        );
        delete session.grants.p.captureTestLocalId;
        session.grants.p.normalWriteConsent = false;
        assert.equal(
          (await post("/uploads/request-url", upload, headers)).status,
          403,
        );
        session.grants.p.normalWriteConsent = true;
        identity.sub = "other-user";
        assert.equal(
          (await post("/uploads/request-url", upload, headers)).status,
          401,
        );
      },
    );
    assert.equal(legacyCalls, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
