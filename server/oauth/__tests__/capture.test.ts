import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createCaptureRouter } from "../capture-router";
import { createOAuthRouter } from "../router";
import { readPilotPolicy } from "../pilot-policy";
import { pilotBoundaryEnabled } from "../pilot-boundary";
import {
  CAPTURE_SCOPE,
  capturePilotEnabled,
  photoSchema,
  captureSchema,
  captureTestId,
} from "../capture-policy";
import {
  AUDIENCE,
  ORIGIN,
  SCOPE,
  type Config,
  type Transport,
} from "../protocol";
import { type Session, type SessionStore } from "../store";
import { discoveryPaths } from "../../../shared/archidoc-oauth-profile";

const id = "11111111-1111-4111-8111-111111111111";
const photo = {
  localId: id,
  fileName: "photo.jpg",
  contentType: "image/jpeg",
  size: 123,
  sha256: "a".repeat(64),
};
const capture = {
  localId: id,
  type: "defaut",
  title: "TEST — Synthetic test",
  location: "SALON",
  capturedAt: "2026-10-02T12:00:00Z",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

async function fixture(expectedLocation: string | null = "SALON") {
  const config: Config = {
    profile: "production",
    captureEnabled: true,
    captureDispatchEnabled: true,
    captureTestLocalId: id,
    secret: "synthetic-client",
    key: Buffer.alloc(32, 1),
    integrationKey: "synthetic-integration",
    databaseUrl: "unused",
    pilot: readPilotPolicy({
      ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
      ARCHIDOC_OAUTH_PILOT_SUBJECT: "owner",
      ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "approved",
    }),
  };
  const key = randomBytes(32).toString("base64url");
  let session: Session | undefined = {
    profile: "production",
    policyFingerprint: config.pilot.enabled ? config.pilot.fingerprint : "",
    credential: randomBytes(32).toString("base64url"),
    csrf: "synthetic-csrf",
    expires: Date.now() + 600000,
    grants: {
      approved: {
        access: "synthetic-access",
        refresh: "synthetic-refresh",
        subject: "owner",
        scope: CAPTURE_SCOPE,
        captureTestLocalId: id,
        expires: Date.now() + 600000,
      },
    },
  };
  let line = Promise.resolve();
  const store: SessionStore = {
    async lock(_id, work) {
      const previous = line;
      let release!: () => void;
      line = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await work({
          load: async () => structuredClone(session),
          save: async (value) => {
            session = structuredClone(value);
          },
          remove: async () => {
            session = undefined;
          },
          rotate: async (_id, value) => {
            session = structuredClone(value);
          },
        });
      } finally {
        release();
      }
    },
  };
  const identity = {
    active: true,
    sub: "owner",
    client_id: "ouvro-web",
    aud: AUDIENCE,
    scope: CAPTURE_SCOPE,
    exp: Math.floor(Date.now() / 1000) + 600,
    iat: Math.floor(Date.now() / 1000),
    project_ids: ["approved"],
  };
  const calls: { path: string; init: RequestInit }[] = [];
  let failure: { code: string; status: number } | undefined;
  let committed = false;
  let loseResponse = false;
  let issuance = 0;
  let ticket = "synthetic-private-ticket";
  const transport: Transport = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, init });
    if (path === "/.well-known/oauth-authorization-server")
      return json({
        issuer: "https://archiouvro.com",
        ...Object.fromEntries(
          Object.entries(discoveryPaths).map(([k, p]) => [
            k,
            `https://archiouvro.com${p}`,
          ]),
        ),
      });
    if (path === "/oauth/introspect") return json(identity);
    if (path === "/oauth/token")
      return json({
        access_token: "issued",
        refresh_token: "issued-refresh",
        token_type: "Bearer",
        expires_in: 600,
        scope: identity.scope,
      });
    if (path === "/oauth/revoke") return json({});
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      `Bearer ${session?.grants.approved?.access}`,
    );
    assert.equal(
      new Headers(init.headers).get("X-OUVRO-API-Key"),
      "synthetic-integration",
    );
    if (failure) return json({ error: failure.code }, failure.status);
    if (path.endsWith("/uploads")) {
      ticket = issuance++ ? `synthetic-renewed-ticket-${issuance}` : ticket;
      return json(
        {
          uploadURL: "https://storage.invalid/synthetic-photo",
          uploadTicket: ticket,
          expiresAt: new Date(Date.now() + 900000).toISOString(),
          method: "PUT",
          headers: { "Content-Type": "image/jpeg" },
        },
        201,
      );
    }
    if (path.endsWith("/snags")) {
      const body = JSON.parse(init.body as string);
      assert.equal(body.uploadTicket, ticket);
      assert.equal(body.location, expectedLocation ?? undefined);
      const duplicate = committed;
      committed = true;
      if (loseResponse) {
        loseResponse = false;
        throw new Error("lost response");
      }
      return json(
        { archidocSnagId: "synthetic-receipt", duplicate },
        duplicate ? 200 : 201,
      );
    }
    if (path.endsWith("/rooms"))
      return json({
        projectId: "approved",
        rooms: [
          { reference: "SALON", name: "SALON", floor: "", roomNumber: "" },
        ],
      });
    assert.equal(path, "/api/ouvro/capture-pilot/projects/approved");
    return json({
      project: {
        id: "approved",
        name: "Synthetic",
        location: "",
        status: "active",
        clientName: "",
        extra: "not exposed",
      },
    });
  };
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createOAuthRouter({ config: () => config, store, transport }),
  );
  app.use(
    "/api",
    createCaptureRouter({ config: () => config, store, transport }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const headers = {
    Cookie: `__Host-ouvro=${key}.${session.credential}`,
    Origin: ORIGIN,
    "X-CSRF-Token": session.csrf,
    "Content-Type": "application/json",
  };
  return {
    config,
    identity,
    calls,
    headers,
    get session() {
      return session!;
    },
    failure: (code: string, status: number) => {
      failure = { code, status };
    },
    lose: () => {
      loseResponse = true;
    },
    request: (path: string, body?: unknown, override = headers) =>
      fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: override,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
      }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("capture gate is explicitly opt-in and strict allowlists exclude legacy payloads", () => {
  assert.equal(
    pilotBoundaryEnabled({
      NODE_ENV: "production",
      ARCHIDOC_CAPTURE_PILOT_ENABLED: "true",
    }),
    true,
  );
  assert.equal(
    capturePilotEnabled({
      NODE_ENV: "production",
      ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
    }),
    false,
  );
  assert.equal(
    capturePilotEnabled({
      NODE_ENV: "production",
      ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
      ARCHIDOC_CAPTURE_PILOT_ENABLED: "true",
    }),
    true,
  );
  for (const extra of [
    { media: [] },
    { capturedBy: "owner" },
    { contractorId: "x" },
    { projectName: "x" },
    { uploadTicket: "x" },
    { objectPath: "x" },
  ])
    assert.equal(
      captureSchema.safeParse({ ...capture, ...extra }).success,
      false,
    );
  for (const change of [
    { contentType: "video/mp4" },
    { size: 12 * 1024 * 1024 + 1 },
    { sha256: "bad" },
    { fileName: "../photo.jpg" },
  ])
    assert.equal(photoSchema.safeParse({ ...photo, ...change }).success, false);
});

test("disabled capture API makes no upstream requests; legacy read consent is not write consent", async () => {
  const f = await fixture();
  try {
    f.config.captureEnabled = false;
    assert.equal((await f.request("/capture-pilot/status")).status, 200);
    assert.equal(
      (await f.request("/auth/archidoc/capture/start", {})).status,
      503,
    );
    assert.equal(f.calls.length, 0);
    f.config.captureEnabled = true;
    delete f.session.grants.approved.scope;
    assert.deepEqual(await (await f.request("/capture-pilot/status")).json(), {
      enabled: true,
      connected: false,
      requiresConsent: true,
    });
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/uploads", photo))
        .status,
      403,
    );
    assert.equal(f.calls.length, 0);
  } finally {
    await f.close();
  }
});

test("single-test configuration fails closed and only exposes its ID after consent", async () => {
  const f = await fixture();
  try {
    for (const value of [undefined, "", "not-a-uuid", id.toUpperCase() + " "]) {
      assert.equal(captureTestId(value), undefined);
      f.config.captureTestLocalId = value;
      for (const [route, body] of [
        ["uploads", photo],
        ["snags", capture],
      ] as const) {
        const response = await f.request(
          `/capture-pilot/projects/approved/${route}`,
          body,
        );
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), {
          error: "CAPTURE_TEST_NOT_CONFIGURED",
        });
      }
    }
    assert.equal(f.calls.length, 0);
    f.config.captureTestLocalId = id;
    const status = await (await f.request("/capture-pilot/status")).json();
    assert.equal(status.testLocalId, id);
    delete f.session.grants.approved.scope;
    assert.equal(
      (await (await f.request("/capture-pilot/status")).json()).testLocalId,
      undefined,
    );
  } finally {
    await f.close();
  }
});

test("other record IDs, reserves and unlabelled captures cannot reach ARCHIDOC", async () => {
  const f = await fixture();
  try {
    const other = "22222222-2222-4222-8222-222222222222";
    for (const [route, body, status] of [
      ["uploads", { ...photo, localId: other }, 403],
      ["uploads", { ...photo, contentType: "image/png" }, 400],
      ["uploads", { ...photo, contentType: "image/webp" }, 400],
      ["snags", { ...capture, localId: other }, 403],
      ["snags", { ...capture, type: "reserve" }, 400],
      ["snags", { ...capture, title: "Unlabelled" }, 400],
    ] as const) {
      const response = await f.request(
        `/capture-pilot/projects/approved/${route}`,
        body,
      );
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { error: "CAPTURE_TEST_ONLY" });
    }
    assert.equal(f.calls.length, 0);
  } finally {
    await f.close();
  }
});

test("older write consent cannot authorize this test; fresh callback is required", async () => {
  const f = await fixture();
  try {
    delete f.session.grants.approved.captureTestLocalId;
    assert.deepEqual(await (await f.request("/capture-pilot/status")).json(), {
      enabled: true,
      connected: false,
      requiresConsent: true,
    });
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/uploads", photo))
        .status,
      403,
    );
    assert.equal(f.calls.length, 0);
    await f.request("/auth/archidoc/capture/start", {});
    const state = f.session.pending!.state;
    assert.equal(
      (
        await f.request(
          `/auth/archidoc/callback?state=${state}&code=synthetic-code&iss=https%3A%2F%2Farchiouvro.com`,
        )
      ).status,
      303,
    );
    assert.equal(f.session.grants.approved.captureTestLocalId, id);
    f.headers.Cookie = f.headers.Cookie.replace(
      /\.[^.]+$/,
      `.${f.session.credential}`,
    );
    f.headers["X-CSRF-Token"] = f.session.csrf;
    assert.equal(
      (await (await f.request("/capture-pilot/status")).json()).connected,
      true,
    );
  } finally {
    await f.close();
  }
});

test("normal photo writes remain disabled until separately enabled, then preserve ordinary titles", async () => {
  const f = await fixture();
  try {
    const normalId = "22222222-2222-4222-8222-222222222222";
    const upload = { ...photo, localId: normalId };
    const fields = {
      ...capture,
      localId: normalId,
      title: "Cracked window frame",
    };
    const base = "/photo-captures/projects/approved";
    assert.equal((await f.request(`${base}/uploads`, upload)).status, 503);
    assert.equal(f.calls.length, 0);
    f.config.normalCaptureEnabled = true;
    assert.equal((await f.request(`${base}/uploads`, upload)).status, 201);
    assert.equal((await f.request(`${base}/snags`, fields)).status, 201);
    const sent = f.calls.find((call) => call.path.endsWith("/snags"))!;
    assert.equal(JSON.parse(sent.init.body as string).title, fields.title);
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/uploads", upload))
        .status,
      403,
    );
    assert.equal(
      (await f.request("/photo-captures/projects/other/uploads", upload))
        .status,
      403,
    );
    assert.equal(
      (await f.request(`${base}/snags`, { ...fields, type: "reserve" })).status,
      400,
    );
  } finally {
    await f.close();
  }
});

test("one nominated normal UUID can send with general and legacy delivery off; all others stay blocked", async () => {
  const f = await fixture(null);
  try {
    const selected = "33333333-3333-4333-8333-333333333333";
    f.config.singleCaptureLocalId = selected;
    f.config.normalCaptureEnabled = false;
    f.config.captureDispatchEnabled = false;
    const base = "/photo-captures/projects/approved";
    const { location: _location, ...original } = capture;
    const fields = {
      ...original,
      localId: selected,
      severity: "minor",
      title: "Photo transfer verification",
      description:
        "Controlled integration check—not a request for remedial work.",
    };
    const status = await (await f.request("/capture-pilot/status")).json();
    assert.equal(status.normalCaptureEnabled, false);
    assert.equal(status.dispatchEnabled, false);
    assert.equal(status.singleCaptureLocalId, selected);
    assert.equal((await f.request(`${base}/uploads`, photo)).status, 403);
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/snags", capture))
        .status,
      403,
    );
    assert.equal(
      (await f.request(`${base}/uploads`, { ...photo, localId: selected }))
        .status,
      201,
    );
    assert.equal(
      (await f.request(`${base}/snags`, { ...fields, severity: "major" }))
        .status,
      400,
    );
    assert.equal(
      (await f.request(`${base}/snags`, { ...fields, location: "SALON" }))
        .status,
      400,
    );
    assert.equal((await f.request(`${base}/snags`, fields)).status, 201);
    assert.equal(
      (await f.request("/photo-captures/projects/other/snags", fields)).status,
      403,
    );
    const submits = f.calls.filter((call) => call.path.endsWith("/snags"));
    assert.equal(submits.length, 1);
    assert.equal(
      JSON.parse(submits[0].init.body as string).title,
      fields.title,
    );
  } finally {
    await f.close();
  }
});

test("previously issued non-JPEG uploads cannot be submitted after activation", async () => {
  const f = await fixture();
  try {
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    f.session.captureUploads![id].photo.contentType = "image/png";
    const response = await f.request(
      "/capture-pilot/projects/approved/snags",
      capture,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "CAPTURE_TEST_ONLY" });
    assert.equal(
      f.calls.filter((call) => call.path.endsWith("/snags")).length,
      0,
    );
  } finally {
    await f.close();
  }
});

test("the test payload preserves exact room reference and manual detail", async () => {
  const location = "  SALON  — près de la porte";
  const f = await fixture(location);
  try {
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/uploads", photo))
        .status,
      201,
    );
    const response = await f.request("/capture-pilot/projects/approved/snags", {
      ...capture,
      location,
    });
    assert.equal(response.status, 201);
    const sent = f.calls.find((call) => call.path.endsWith("/snags"));
    const body = JSON.parse(sent!.init.body as string);
    assert.equal(body.location, location);
    assert.equal(body.type, "defaut");
    assert.equal(body.title, capture.title);
  } finally {
    await f.close();
  }
});

test("fresh explicit capture start uses exact scope set and S256; old start stays read-only", async () => {
  const f = await fixture();
  try {
    for (const [path, scope] of [
      ["/auth/archidoc/capture/start", CAPTURE_SCOPE],
      ["/auth/archidoc/start", SCOPE],
    ]) {
      const result = await (await f.request(path, {})).json();
      const url = new URL(result.authorizationUrl);
      assert.equal(url.searchParams.get("scope"), scope);
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      assert.equal(url.searchParams.get("project_id"), "approved");
    }
  } finally {
    await f.close();
  }
});

test("normal browser consent is distinct from the pilot and disabled by default", async () => {
  const previous = process.env.ARCHIDOC_NORMAL_WRITES_ENABLED;
  const previousConsent = process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED;
  delete process.env.ARCHIDOC_NORMAL_WRITES_ENABLED;
  delete process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED;
  const f = await fixture();
  try {
    assert.equal((await f.request("/auth/archidoc/normal/start", { projectId: "approved" })).status, 503);
    process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED = "true";
    const before = await f.request("/auth/archidoc/status?projectId=approved");
    assert.equal((await before.json()).writeConnected, false);
    const start = await f.request("/auth/archidoc/normal/start", { projectId: "approved" });
    assert.equal(start.status, 200);
    assert.equal(new URL((await start.json()).authorizationUrl).searchParams.get("scope"), CAPTURE_SCOPE);
    assert.equal(f.session.pending?.normalWrite, true);
    const state = f.session.pending!.state;
    const response = await f.request(`/auth/archidoc/callback?code=synthetic&state=${state}`);
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")!).pathname, "/");
    assert.equal(f.session.grants.approved.normalWriteConsent, true);
    assert.equal(f.session.grants.approved.captureTestLocalId, undefined);
    assert.equal(f.session.grants.approved.scope, CAPTURE_SCOPE);
    const status = await f.request("/auth/archidoc/status?projectId=approved", undefined, {
      ...f.headers,
      Cookie: `${f.headers.Cookie.split(".")[0]}.${f.session.credential}`,
      "X-CSRF-Token": f.session.csrf,
    });
    const body = await status.json();
    assert.equal(body.normalConsentEnabled, true);
    assert.equal(body.writeConnected, true);
    assert.equal(body.normalWritesEnabled, false);
    assert.equal(status.headers.get("X-Ouvro-Normal-Writes"), "false");
    assert.equal(status.headers.get("X-Ouvro-Normal-Consent"), "true");
  } finally {
    if (previous === undefined) delete process.env.ARCHIDOC_NORMAL_WRITES_ENABLED;
    else process.env.ARCHIDOC_NORMAL_WRITES_ENABLED = previous;
    if (previousConsent === undefined) delete process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED;
    else process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED = previousConsent;
    await f.close();
  }
});

test("capture callback persists approved scopes and returns to restricted page", async () => {
  const f = await fixture();
  try {
    await f.request("/auth/archidoc/capture/start", {});
    const state = f.session.pending!.state;
    const result = await f.request(
      `/auth/archidoc/callback?state=${state}&code=synthetic-code&iss=https%3A%2F%2Farchiouvro.com`,
    );
    assert.equal(result.status, 303);
    assert.equal(
      result.headers.get("location"),
      `${ORIGIN}/photo-capture?archidocAuth=connected`,
    );
    assert.equal(f.session.grants.approved.scope, CAPTURE_SCOPE);
    assert.equal(f.session.grants.approved.captureTestLocalId, id);
    assert.ok(f.session.grants.approved.access === "issued");
  } finally {
    await f.close();
  }
});

test("provider scope downgrade never creates a write grant", async () => {
  const f = await fixture();
  try {
    delete f.session.grants.approved;
    await f.request("/auth/archidoc/capture/start", {});
    f.identity.scope = SCOPE;
    const result = await f.request(
      `/auth/archidoc/callback?state=${f.session.pending!.state}&code=synthetic-code`,
    );
    assert.match(result.headers.get("location")!, /archidocAuth=failed$/);
    assert.equal(f.session.grants.approved, undefined);
  } finally {
    await f.close();
  }
});

test("project mismatch, native bearer, CSRF, missing session and wrong identity fail closed", async () => {
  const f = await fixture();
  try {
    assert.equal(
      (await f.request("/capture-pilot/projects/other/uploads", photo)).status,
      403,
    );
    assert.equal(
      (
        await f.request("/capture-pilot/status", undefined, {
          ...f.headers,
          Authorization: "Bearer native",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request("/capture-pilot/projects/approved/uploads", photo, {
          ...f.headers,
          Origin: "https://evil.invalid",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request("/capture-pilot/projects/approved", undefined, {
          ...f.headers,
          Cookie: "",
        })
      ).status,
      401,
    );
    assert.equal(f.calls.length, 0);
    f.identity.sub = "other";
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/uploads", photo))
        .status,
      401,
    );
    assert.ok(f.calls.every((c) => !c.path.includes("capture-pilot")));
  } finally {
    await f.close();
  }
});

test("project and plain room reads expose only allowed fields", async () => {
  const f = await fixture();
  try {
    const result = await (
      await f.request("/capture-pilot/projects/approved")
    ).json();
    assert.deepEqual(Object.keys(result.project), [
      "id",
      "name",
      "location",
      "status",
      "clientName",
    ]);
    const rooms = await (
      await f.request("/capture-pilot/projects/approved/rooms")
    ).json();
    assert.equal(rooms.rooms[0].reference, "SALON");
    assert.equal(rooms.rooms[0].floor, "");
  } finally {
    await f.close();
  }
});

test("tickets stay server-side; upload issuance is reused; same UUID cannot change photo", async () => {
  const f = await fixture();
  try {
    const result = await (
      await f.request("/capture-pilot/projects/approved/uploads", photo)
    ).json();
    assert.equal(result.uploadTicket, undefined);
    assert.equal(
      f.session.captureUploads![id].ticket,
      "synthetic-private-ticket",
    );
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    assert.equal(f.calls.filter((c) => c.path.endsWith("/uploads")).length, 1);
    assert.equal(
      (
        await f.request("/capture-pilot/projects/approved/uploads", {
          ...photo,
          sha256: "b".repeat(64),
        })
      ).status,
      409,
    );
  } finally {
    await f.close();
  }
});

test("lost submission response replays exactly, including signed expired ticket; changed fields stop", async () => {
  const f = await fixture();
  try {
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    f.lose();
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/snags", capture))
        .status,
      503,
    );
    f.session.captureUploads![id].expiresAt = "2020-01-01T00:00:00Z";
    const result = await f.request(
      "/capture-pilot/projects/approved/snags",
      capture,
    );
    assert.deepEqual(await result.json(), {
      archidocSnagId: "synthetic-receipt",
      duplicate: true,
    });
    assert.equal(f.calls.filter((c) => c.path.endsWith("/uploads")).length, 1);
    assert.equal(
      (
        await f.request("/capture-pilot/projects/approved/snags", {
          ...capture,
          title: "TEST — Changed",
        })
      ).status,
      409,
    );
    assert.equal(f.calls.filter((c) => c.path.endsWith("/snags")).length, 2);
  } finally {
    await f.close();
  }
});

test("current authorization is checked again before attachment and expired upload renewal", async () => {
  const f = await fixture();
  try {
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    f.session.captureUploads![id].expiresAt = "2020-01-01T00:00:00Z";
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    assert.equal(f.calls.filter((c) => c.path.endsWith("/uploads")).length, 2);
    f.identity.active = false;
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/snags", capture))
        .status,
      401,
    );
    assert.ok(
      !f.calls.some(
        (c) => c.path.endsWith("/snags") || c.path === "/oauth/token",
      ),
    );
  } finally {
    await f.close();
  }
});

test("logout and fresh consent recover an ambiguous capture with new issuance and unchanged identity", async () => {
  const f = await fixture();
  try {
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    const oldTicket = f.session.captureUploads![id].ticket;
    f.lose();
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/snags", capture))
        .status,
      503,
    );
    await f.request("/auth/archidoc/logout", {});
    const bootstrap = await f.request("/auth/archidoc/status");
    f.headers.Cookie = bootstrap.headers.get("set-cookie")!.split(";")[0];
    f.headers["X-CSRF-Token"] = (await bootstrap.json()).csrfToken;
    await f.request("/auth/archidoc/capture/start", {});
    const callback = await f.request(
      `/auth/archidoc/callback?state=${f.session.pending!.state}&code=synthetic-code`,
    );
    assert.equal(callback.status, 303);
    f.headers.Cookie = callback.headers.get("set-cookie")!.split(";")[0];
    f.headers["X-CSRF-Token"] = f.session.csrf;
    assert.equal(f.session.captureUploads, undefined);
    // Browser's submit checkpoint is tried first; only a definite missing ticket
    // allows replacement issuance. No new UUID, filename, bytes or fields.
    const missing = await f.request(
      "/capture-pilot/projects/approved/snags",
      capture,
    );
    assert.deepEqual(await missing.json(), { error: "UPLOAD_EXPIRED" });
    await f.request("/capture-pilot/projects/approved/uploads", photo);
    assert.notEqual(f.session.captureUploads![id].ticket, oldTicket);
    const result = await f.request(
      "/capture-pilot/projects/approved/snags",
      capture,
    );
    assert.deepEqual(await result.json(), {
      archidocSnagId: "synthetic-receipt",
      duplicate: true,
    });
    const uploads = f.calls.filter((c) => c.path.endsWith("/uploads"));
    assert.equal(uploads.length, 2);
    assert.deepEqual(
      JSON.parse(uploads[0].init.body as string),
      JSON.parse(uploads[1].init.body as string),
    );
  } finally {
    await f.close();
  }
});

test("delivery defaults closed while consent, project reads and synthetic issuance remain separate", async () => {
  const f = await fixture();
  try {
    delete f.config.captureDispatchEnabled;
    const status = await (await f.request("/capture-pilot/status")).json();
    assert.equal(status.connected, true);
    assert.equal(status.dispatchEnabled, false);
    assert.equal(
      (await f.request("/capture-pilot/projects/approved")).status,
      200,
    );
    const upload = await f.request(
      "/capture-pilot/projects/approved/uploads",
      photo,
    );
    assert.equal(upload.status, 201);
    const ticket = f.session.captureUploads![id].ticket;
    const before = f.calls.length;
    const paused = await f.request(
      "/capture-pilot/projects/approved/snags",
      capture,
    );
    assert.equal(paused.status, 503);
    assert.deepEqual(await paused.json(), { error: "CAPTURE_DISPATCH_PAUSED" });
    assert.equal(
      f.calls.length,
      before,
      "disabled delivery never reaches upstream",
    );
    assert.equal(f.session.captureUploads![id].ticket, ticket);
    assert.equal(f.session.captureUploads![id].submitted, undefined);
    f.config.captureDispatchEnabled = true;
    assert.equal(
      (await f.request("/capture-pilot/projects/approved/snags", capture))
        .status,
      201,
    );
  } finally {
    await f.close();
  }
});

for (const [code, status] of [
  ["UPLOAD_EXPIRED", 409],
  ["PHOTO_NOT_UPLOADED", 409],
  ["IDEMPOTENCY_CONFLICT", 409],
  ["PHOTO_CONTENT_MISMATCH", 422],
  ["INVALID_PHOTO", 422],
  ["ROOM_NOT_IN_PROJECT", 422],
  ["insufficient_scope", 403],
  ["PROJECT_FORBIDDEN", 403],
  ["invalid_token", 401],
  ["rate_limited", 429],
  ["temporarily_unavailable", 503],
  ["CAPTURE_PILOT_DISABLED", 503],
] as const) {
  test(`safe upstream ${code} is preserved, without fallback or automatic token refresh`, async () => {
    const f = await fixture();
    try {
      await f.request("/capture-pilot/projects/approved/uploads", photo);
      f.failure(code, status);
      const result = await f.request(
        "/capture-pilot/projects/approved/snags",
        capture,
      );
      assert.equal(result.status, status);
      assert.deepEqual(await result.json(), { error: code });
      assert.ok(
        !f.calls.some(
          (c) => c.path === "/oauth/token" || c.path === "/api/ouvro/snags",
        ),
      );
      assert.ok(f.session.captureUploads![id].submitted);
    } finally {
      await f.close();
    }
  });
}
