import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { createOAuthRouter } from "../router";
import type { RoomEvent } from "../room-recovery";
import {
  configuration,
  Protocol,
  ORIGIN,
  CALLBACK,
  AUDIENCE,
  SCOPE,
  type Transport,
  type Config,
} from "../protocol";
import { seal, unseal, type Session, type SessionStore } from "../store";
import { readPilotPolicy } from "../pilot-policy";
import {
  ARCHIDOC_DEV_ORIGIN,
  ARCHIDOC_DEV_CALLBACK,
  OUVRO_DEV_ORIGIN,
  discoveryPaths,
} from "../../../shared/archidoc-oauth-profile";

class MemoryStore implements SessionStore {
  rows = new Map<string, Session>();
  queues = new Map<string, Promise<void>>();
  calls = 0;
  async lock<T>(
    id: string,
    fn: Parameters<SessionStore["lock"]>[1],
  ): Promise<T> {
    this.calls++;
    const previous = this.queues.get(id) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => {
      release = r;
    });
    this.queues.set(
      id,
      previous.then(() => next),
    );
    await previous;
    try {
      return (await fn({
        load: async () => structuredClone(this.rows.get(id)),
        save: async (value) => {
          this.rows.set(id, structuredClone(value));
        },
        remove: async () => {
          this.rows.delete(id);
        },
        rotate: async (newId, value) => {
          this.rows.delete(id);
          this.rows.set(newId, structuredClone(value));
        },
      })) as T;
    } finally {
      release();
    }
  }
}
const config: Config = {
  secret: "fixture-secret",
  key: randomBytes(32),
  databaseUrl: "unused",
  integrationKey: "fixture-integration",
  pilot: readPilotPolicy({
    ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
    ARCHIDOC_OAUTH_PILOT_SUBJECT: "user",
    ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "p",
  }),
};
const tokens = {
  access_token: "access",
  refresh_token: "refresh",
  token_type: "Bearer",
  expires_in: 600,
  scope: SCOPE,
};
const identity = (client = "ouvro-web", project = "p") => ({
  active: true,
  sub: "user",
  client_id: client,
  aud: AUDIENCE,
  scope: SCOPE,
  exp: Math.floor(Date.now() / 1000) + 600,
  iat: Math.floor(Date.now() / 1000),
  project_ids: [project],
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const metadata = (origin: string) => ({
  issuer: "https://archiouvro.com",
  ...Object.fromEntries(
    Object.entries(discoveryPaths).map(([k, v]) => [k, origin + v]),
  ),
});
async function fixture(
  transport: Transport,
  enabled = true,
  development = false,
  currentConfig = () => config,
) {
  const store = new MemoryStore();
  const roomEvents: RoomEvent[] = [];
  const app = express();
  app.use(
    express.json({
      limit: "4kb",
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      },
    }),
  );
  app.use(
    "/api",
    createOAuthRouter({
      roomLogger: (event) => roomEvents.push(event),
      config: () =>
        enabled
          ? {
              ...currentConfig(),
              profile: development ? "development" : "production",
            }
          : undefined,
      store,
      transport: (url, init) =>
        url.endsWith("/.well-known/oauth-authorization-server")
          ? Promise.resolve(
              json(
                metadata(
                  development ? ARCHIDOC_DEV_ORIGIN : "https://archiouvro.com",
                ),
              ),
            )
          : transport(url, init),
    }),
  );
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const request = (path: string, init?: RequestInit) =>
    fetch(base + path, { ...init, redirect: "manual" });
  const close = () => new Promise<void>((r) => server.close(() => r()));
  const seed = () => {
    const id = randomBytes(32).toString("base64url");
    const session: Session = {
      profile: development ? "development" : "production",
      policyFingerprint: config.pilot?.enabled
        ? config.pilot.fingerprint
        : undefined,
      credential: randomBytes(32).toString("base64url"),
      csrf: "fixture-csrf",
      expires: Date.now() + 600000,
      grants: {
        p: {
          access: "access",
          refresh: "refresh",
          subject: "user",
          expires: Date.now() + 600000,
        },
      },
    };
    store.rows.set(id, session);
    return {
      id,
      session,
      headers: {
        Cookie: `__Host-ouvro=${id}.${session.credential}`,
        Origin: ORIGIN,
        "X-CSRF-Token": session.csrf,
        "Content-Type": "application/json",
      },
    };
  };
  return { store, request, close, seed, roomEvents };
}
test("room-only sign-in lets the phone read rooms without the pilot and never unlocks writes", async () => {
  const { roomSigninEnabled, normalConsentEnabled, normalWritesEnabled } =
    await import("../normal-write-policy");
  const { pilotBoundaryEnabled } = await import("../pilot-boundary");
  const flagEnv = {
    NODE_ENV: "production",
    ARCHIDOC_ROOM_SIGNIN_ENABLED: "true",
  };
  assert.equal(roomSigninEnabled(flagEnv), true);
  assert.equal(normalConsentEnabled(flagEnv), false);
  assert.equal(normalWritesEnabled(flagEnv), false);
  assert.equal(
    pilotBoundaryEnabled(flagEnv),
    false,
    "key-based sending stays open",
  );

  const saved = {
    room: process.env.ARCHIDOC_ROOM_SIGNIN_ENABLED,
    consent: process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED,
    writes: process.env.ARCHIDOC_NORMAL_WRITES_ENABLED,
  };
  delete process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED;
  delete process.env.ARCHIDOC_NORMAL_WRITES_ENABLED;
  const noPilot = { ...config, pilot: undefined };
  const f = await fixture(
    async (url) => {
      if (url.endsWith("/oauth/introspect"))
        return json({
          ...identity("ouvro-expo-go", "site-project"),
          sub: "site-user",
          scope: SCOPE,
          active: true,
        });
      if (url.endsWith("/api/ouvro/projects/site-project/rooms"))
        return json({
          projectId: "site-project",
          rooms: [
            { reference: "r1", name: "Cuisine", floor: "RDC", roomNumber: "1" },
          ],
        });
      throw new Error(`Unexpected upstream request: ${url}`);
    },
    true,
    false,
    () => noPilot,
  );
  const native = { headers: { Authorization: "Bearer fixture-native" } };
  try {
    delete process.env.ARCHIDOC_ROOM_SIGNIN_ENABLED;
    assert.equal(
      (await f.request("/project-rooms?projectId=site-project", native)).status,
      403,
      "without the flag the retired pilot still refuses native room reads",
    );
    process.env.ARCHIDOC_ROOM_SIGNIN_ENABLED = "true";
    const status = await f.request(
      "/auth/archidoc/status?projectId=site-project",
      native,
    );
    assert.equal(status.status, 200);
    assert.equal(status.headers.get("X-Ouvro-Normal-Consent"), "false");
    assert.equal(status.headers.get("X-Ouvro-Normal-Writes"), "false");
    const body = await status.json();
    assert.equal(body.connected, true);
    assert.equal(body.writeConnected, false);
    const rooms = await f.request(
      "/project-rooms?projectId=site-project",
      native,
    );
    assert.equal(rooms.status, 200);
    assert.deepEqual(
      (await rooms.json()).rooms.map((r: { name: string }) => r.name),
      ["Cuisine"],
    );
    assert.equal(
      (
        await f.request("/auth/archidoc/normal/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: "site-project" }),
        })
      ).status,
      503,
      "write consent stays unavailable",
    );
  } finally {
    await f.close();
    for (const [key, value] of [
      ["ARCHIDOC_ROOM_SIGNIN_ENABLED", saved.room],
      ["ARCHIDOC_NORMAL_CONSENT_ENABLED", saved.consent],
      ["ARCHIDOC_NORMAL_WRITES_ENABLED", saved.writes],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("normal production consent works beyond the historical pilot without upgrading old grants", async () => {
  const previousConsent = process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED;
  const previousWrites = process.env.ARCHIDOC_NORMAL_WRITES_ENABLED;
  process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED = "true";
  process.env.ARCHIDOC_NORMAL_WRITES_ENABLED = "false";
  const captureScope =
    "ouvro:rooms:read ouvro:projects:read ouvro:captures:write";
  let active = true;
  let tokenProject = "normal-project";
  let tokenSubject = "normal-user";
  let tokenScope = SCOPE;
  let tokenClient = "ouvro-web";
  let currentConfig = config;
  let exchanges = 0;
  const f = await fixture(
    async (url) => {
      if (url.endsWith("/oauth/introspect"))
        return json({
          ...identity(tokenClient, tokenProject),
          sub: tokenSubject,
          scope: tokenScope,
          active,
        });
      if (url.endsWith("/oauth/token")) {
        exchanges++;
        return json({ ...tokens, scope: captureScope });
      }
      if (url.endsWith("/oauth/revoke")) return json({});
      throw new Error(`Unexpected upstream request: ${url}`);
    },
    true,
    false,
    () => currentConfig,
  );
  try {
    const { id, session, headers } = f.seed();
    session.captureUploads = { retained: { note: "historical evidence" } };
    const oldGrant = structuredClone(session.grants.p);
    const status = await f.request(
      "/auth/archidoc/status?projectId=normal-project",
      { headers },
    );
    assert.equal(status.status, 200);
    assert.equal((await status.json()).connected, false);
    assert.deepEqual(f.store.rows.get(id)!.grants.p, oldGrant);
    assert.deepEqual(
      f.store.rows.get(id)!.captureUploads,
      session.captureUploads,
    );
    assert.equal(
      (
        await f.request("/auth/archidoc/normal/start", {
          method: "POST",
          headers,
          body: "{}",
        })
      ).status,
      400,
      "normal consent cannot silently select the pilot project",
    );
    const start = await f.request("/auth/archidoc/normal/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ projectId: "normal-project" }),
    });
    assert.equal(start.status, 200);
    const authorization = new URL((await start.json()).authorizationUrl);
    assert.equal(
      authorization.searchParams.get("project_id"),
      "normal-project",
    );
    assert.equal(authorization.searchParams.get("scope"), captureScope);
    tokenScope = captureScope;
    const callback = await f.request(
      `/auth/archidoc/callback?state=${authorization.searchParams.get("state")}&code=fixture-code`,
      { headers },
    );
    assert.equal(callback.status, 303);
    assert.match(callback.headers.get("location")!, /archidocAuth=connected/);
    assert.equal(exchanges, 1);
    const current = f.store.rows.get(id)!;
    assert.equal(current.grants["normal-project"].subject, "normal-user");
    assert.equal(current.grants["normal-project"].normalWriteConsent, true);
    assert.deepEqual(current.captureUploads, session.captureUploads);
    const cookie = callback.headers.get("set-cookie")!.split(";")[0];
    const connected = () =>
      f.request("/auth/archidoc/status?projectId=normal-project", {
        headers: { Cookie: cookie },
      });
    assert.equal((await connected()).status, 200);
    currentConfig = { ...config, pilot: undefined };
    assert.equal(
      (await connected()).status,
      200,
      "normal sessions survive pilot retirement",
    );
    tokenClient = "ouvro-expo-go";
    const nativeStatus = await f.request(
      "/auth/archidoc/status?projectId=normal-project",
      {
        headers: { Authorization: "Bearer fixture-native" },
      },
    );
    assert.equal(nativeStatus.status, 200);
    assert.equal((await nativeStatus.json()).subject, "normal-user");
    tokenClient = "ouvro-web";
    tokenProject = "different-project";
    assert.equal((await connected()).status, 401);
    tokenProject = "normal-project";
    // Use a fresh seeded grant after authorization loss invalidates the prior one.
    const testIdentity = async (subject: string, isActive: boolean) => {
      const fresh = f.seed();
      fresh.session.grants["normal-project"] = {
        ...oldGrant,
        subject: "normal-user",
        scope: SCOPE,
      };
      tokenSubject = subject;
      active = isActive;
      return f.request("/auth/archidoc/status?projectId=normal-project", {
        headers: fresh.headers,
      });
    };
    assert.equal((await testIdentity("wrong-user", true)).status, 401);
    assert.equal((await testIdentity("normal-user", false)).status, 401);
  } finally {
    await f.close();
    if (previousConsent === undefined)
      delete process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED;
    else process.env.ARCHIDOC_NORMAL_CONSENT_ENABLED = previousConsent;
    if (previousWrites === undefined)
      delete process.env.ARCHIDOC_NORMAL_WRITES_ENABLED;
    else process.env.ARCHIDOC_NORMAL_WRITES_ENABLED = previousWrites;
  }
});

test("retired pending capture callbacks consume state without exchanging tokens or changing retained evidence", async () => {
  for (const denied of [false, true]) {
    let calls = 0;
    const f = await fixture(async () => {
      calls++;
      throw new Error("retired flow must not contact ARCHIDOC");
    });
    try {
      const { id, session, headers } = f.seed();
      session.captureUploads = {
        historical: {
          ticket: "fixture-evidence",
          submitted: { title: "retained" },
        },
      };
      session.pending = {
        state: "s".repeat(43),
        verifier: "v".repeat(43),
        project: "p",
        expires: Date.now() + 600000,
        scope: "ouvro:rooms:read ouvro:projects:read ouvro:captures:write",
      };
      const evidence = structuredClone(session.captureUploads);
      const grants = structuredClone(session.grants);
      const response = await f.request(
        `/auth/archidoc/callback?state=${session.pending.state}&${denied ? "error=access_denied" : "code=fixture-code"}`,
        { headers },
      );
      assert.equal(response.status, 303);
      assert.equal(
        response.headers.get("location"),
        `${ORIGIN}/archidoc-pilot?archidocAuth=failed`,
      );
      assert.equal(calls, 0);
      const saved = f.store.rows.get(id)!;
      assert.equal(saved.pending, undefined);
      assert.deepEqual(saved.captureUploads, evidence);
      assert.deepEqual(saved.grants, grants);
    } finally {
      await f.close();
    }
  }
});

test("explicit configuration gate, distinct secrets, 32-byte encryption key", () => {
  assert.equal(configuration({}), undefined);
  const env = {
    ARCHIDOC_OAUTH_ENABLED: "true",
    ARCHIDOC_OAUTH_CLIENT_SECRET: "dedicated",
    ARCHIDOC_OAUTH_ENCRYPTION_KEY: config.key.toString("base64"),
    OUVRO_API_KEY: "integration",
    DATABASE_URL: "postgres://unused",
  };
  assert.ok(configuration(env));
  assert.equal(
    configuration({ ...env, ARCHIDOC_OAUTH_ENABLED: "TRUE" }),
    undefined,
  );
  assert.equal(
    configuration({ ...env, ARCHIDOC_OAUTH_CLIENT_SECRET: "integration" }),
    undefined,
  );
  assert.equal(
    configuration({ ...env, ARCHIDOC_OAUTH_ENCRYPTION_KEY: "bad" }),
    undefined,
  );
  assert.equal(
    configuration({
      ...env,
      NODE_ENV: "development",
      ARCHIDOC_OAUTH_DEV_ENABLED: "true",
    })?.profile,
    "development",
  );
  assert.equal(
    configuration({
      ...env,
      NODE_ENV: "production",
      ARCHIDOC_OAUTH_DEV_ENABLED: "true",
    })?.profile,
    "production",
  );
});
test("production pilot is explicit and fails closed without exact subject/project config", () => {
  const env = {
    ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
    ARCHIDOC_OAUTH_PILOT_SUBJECT: "fixture-person",
    ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "fixture-project",
  };
  const policy = readPilotPolicy(env);
  assert.equal(policy.enabled, true);
  for (const patch of [
    { ARCHIDOC_OAUTH_PILOT_ENABLED: undefined },
    { ARCHIDOC_OAUTH_PILOT_ENABLED: "TRUE" },
    { ARCHIDOC_OAUTH_PILOT_SUBJECT: undefined },
    { ARCHIDOC_OAUTH_PILOT_SUBJECT: " x" },
    { ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "" },
    { ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "x\n" },
  ])
    assert.deepEqual(readPilotPolicy({ ...env, ...patch }), { enabled: false });
  for (const patch of [
    { ARCHIDOC_OAUTH_PILOT_SUBJECT: "other" },
    { ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "other" },
  ]) {
    assert.notDeepEqual(readPilotPolicy({ ...env, ...patch }), policy);
  }
});
test("disabled pilot denies production reads/start/native but permits owned CSRF bootstrap and logout", async () => {
  let calls = 0;
  const f = await fixture(
    async (url) => {
      calls++;
      if (url.endsWith("/introspect")) return json({ active: false });
      assert.ok(url.endsWith("/revoke"));
      return new Response(null, { status: 200 });
    },
    true,
    false,
    () => ({ ...config, pilot: undefined }),
  );
  try {
    assert.deepEqual(await (await f.request("/auth/archidoc/pilot")).json(), {
      enabled: false,
      connected: false,
    });
    assert.equal(f.store.rows.size, 0);
    assert.equal(f.store.calls, 0);
    const { id, session, headers } = f.seed();
    session.grants.p.expires = 1;
    session.pending = {
      state: "a".repeat(43),
      verifier: "b".repeat(43),
      project: "p",
      expires: Date.now() + 60000,
    };
    const cleanup = await (
      await f.request("/auth/archidoc/status", { headers })
    ).json();
    assert.deepEqual(cleanup, {
      enabled: false,
      connected: false,
      csrfToken: session.csrf,
    });
    assert.equal(f.store.rows.get(id)!.pending, undefined);
    assert.equal(f.store.rows.get(id)!.policyFingerprint, undefined);
    for (const path of [
      "/auth/archidoc/status?projectId=p",
      "/project-rooms?projectId=p",
    ]) {
      assert.equal((await f.request(path, { headers })).status, 503);
      assert.equal(
        (await f.request(path, { headers: { Authorization: "Bearer native" } }))
          .status,
        403,
      );
    }
    assert.equal(
      (
        await f.request("/auth/archidoc/start", {
          method: "POST",
          headers,
          body: "{}",
        })
      ).status,
      503,
    );
    assert.equal(calls, 0);
    assert.equal(
      (
        await f.request("/auth/archidoc/logout", {
          method: "POST",
          headers,
          body: "{}",
        })
      ).status,
      200,
    );
    assert.equal(calls, 3);
    assert.equal(f.store.rows.has(id), false);
  } finally {
    await f.close();
  }
});
test("pilot metadata hides subject/project until connected; start selects only server project and rate limits", async () => {
  const f = await fixture(async (url) => {
    assert.ok(url.endsWith("/introspect"));
    return json(identity());
  });
  try {
    const fresh = await (await f.request("/auth/archidoc/pilot")).json();
    assert.equal(fresh.enabled, true);
    assert.equal(fresh.projectId, undefined);
    assert.equal(fresh.subject, undefined);
    const { headers } = f.seed();
    const connected = await (
      await f.request("/auth/archidoc/pilot", { headers })
    ).json();
    assert.equal(connected.connected, true);
    assert.equal(connected.projectId, "p");
    assert.equal(connected.subject, undefined);
    assert.equal(
      (
        await f.request("/auth/archidoc/start", {
          method: "POST",
          headers,
          body: '{"projectId":"q"}',
        })
      ).status,
      403,
    );
    assert.equal(
      (await f.request("/project-rooms?projectId=q", { headers })).status,
      403,
    );
    for (let i = 0; i < 5; i++) {
      const start = await f.request("/auth/archidoc/start", {
        method: "POST",
        headers,
        body: "{}",
      });
      assert.equal(start.status, 200);
      assert.equal(
        new URL((await start.json()).authorizationUrl).searchParams.get(
          "project_id",
        ),
        "p",
      );
    }
    const limited = await f.request("/auth/archidoc/start", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after"), "60");
    assert.equal(
      (await f.request("/auth/archidoc/pilot?projectId=p", { headers })).status,
      400,
    );
    assert.equal(
      (
        await f.request("/auth/archidoc/pilot", {
          headers: { ...headers, Authorization: "Bearer native" },
        })
      ).status,
      403,
    );
  } finally {
    await f.close();
  }
});
test("unbound and stale production sessions cannot read, refresh, or finish pending login", async () => {
  for (const fingerprint of [undefined, "obsolete-policy"]) {
    const cleanup: string[] = [];
    const cleared: boolean[] = [];
    const f = await fixture(async (url, init) => {
      cleanup.push(url);
      cleared.push(
        Object.keys([...f.store.rows.values()][0].grants).length === 0,
      );
      assert.ok(url.endsWith("/revoke"));
      assert.deepEqual(
        [...f.store.rows.values()][0].grants,
        {},
        "invalidate durably before cleanup",
      );
      assert.ok(
        ["refresh", "access"].includes(
          new URLSearchParams(init.body as string).get("token")!,
        ),
      );
      throw new Error("cleanup unavailable");
    });
    try {
      const { id, session, headers } = f.seed();
      session.policyFingerprint = fingerprint;
      session.grants.p.expires = 1;
      session.pending = {
        state: "a".repeat(43),
        verifier: "b".repeat(43),
        project: "p",
        expires: Date.now() + 60000,
      };
      const path = `/auth/archidoc/callback?state=${session.pending.state}&code=code`;
      assert.equal((await f.request(path, { headers })).status, 403);
      assert.deepEqual(f.store.rows.get(id)!.grants, {});
      assert.equal(f.store.rows.get(id)!.pending, undefined);
      assert.equal(
        (await f.request("/project-rooms?projectId=p", { headers })).status,
        401,
      );
      assert.equal(cleanup.length, 2);
      assert.ok(cleanup.every((url) => url.endsWith("/revoke")));
      assert.deepEqual(cleared, [true, true]);
    } finally {
      await f.close();
    }
  }
});
test("pilot rejects callback and refresh identity mismatch, revokes both issued tokens without persistence", async () => {
  for (const flow of ["callback", "refresh"] as const)
    for (const patch of [
      { sub: "wrong-person" },
      { project_ids: ["wrong-project"] },
    ]) {
      const revoked: string[] = [];
      let exchanges = 0;
      const f = await fixture(async (url, init) => {
        if (url.endsWith("/token")) {
          exchanges++;
          return json(tokens);
        }
        if (url.endsWith("/introspect"))
          return json({
            ...identity(),
            ...(flow === "refresh" && exchanges === 0 ? {} : patch),
          });
        if (url.endsWith("/rooms"))
          return json({ error: "invalid_token" }, 401);
        assert.ok(url.endsWith("/revoke"));
        revoked.push(new URLSearchParams(init.body as string).get("token")!);
        throw new Error("revocation unavailable");
      });
      try {
        const { id, session, headers } = f.seed();
        session.grants = flow === "callback" ? {} : session.grants;
        if (flow === "refresh") session.grants.p.expires = 1;
        session.pending = {
          state: "a".repeat(43),
          verifier: "b".repeat(43),
          project: "p",
          expires: Date.now() + 60000,
        };
        const path =
          flow === "callback"
            ? `/auth/archidoc/callback?state=${session.pending.state}&code=code`
            : "/project-rooms?projectId=p";
        const result = await f.request(path, { headers });
        assert.equal(result.status, flow === "callback" ? 303 : 401);
        if (flow === "callback")
          assert.equal(
            result.headers.get("location"),
            ORIGIN + "/archidoc-pilot?archidocAuth=failed",
          );
        assert.deepEqual(f.store.rows.get(id)!.grants, {});
        assert.deepEqual(revoked, ["refresh", "access"]);
        await f.request(path, { headers });
        assert.equal(exchanges, 1);
      } finally {
        await f.close();
      }
    }
});
test("changing approved subject or project invalidates previously bound sessions", async () => {
  for (const patch of [
    { ARCHIDOC_OAUTH_PILOT_SUBJECT: "replacement-person" },
    { ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "replacement-project" },
  ]) {
    let current = config;
    const cleanup: string[] = [];
    const f = await fixture(
      async (url) => {
        cleanup.push(url);
        return new Response(null, { status: 200 });
      },
      true,
      false,
      () => current,
    );
    try {
      const { headers, id } = f.seed();
      current = {
        ...config,
        pilot: readPilotPolicy({
          ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
          ARCHIDOC_OAUTH_PILOT_SUBJECT: "user",
          ARCHIDOC_OAUTH_PILOT_PROJECT_ID: "p",
          ...patch,
        }),
      };
      const metadata = await (
        await f.request("/auth/archidoc/pilot", { headers })
      ).json();
      assert.deepEqual(metadata, {
        enabled: true,
        connected: false,
        csrfToken: "fixture-csrf",
      });
      assert.deepEqual(f.store.rows.get(id)!.grants, {});
      assert.equal(f.store.rows.get(id)!.policyFingerprint, undefined);
      assert.equal(cleanup.length, 2);
      assert.ok(cleanup.every((url) => url.endsWith("/revoke")));
    } finally {
      await f.close();
    }
  }
});
test("callback for a disallowed pending project consumes state without exchanging tokens", async () => {
  let calls = 0;
  const f = await fixture(async () => {
    calls++;
    throw new Error("must not exchange");
  });
  try {
    const { headers, session, id } = f.seed();
    session.pending = {
      state: "a".repeat(43),
      verifier: "b".repeat(43),
      project: "q",
      expires: Date.now() + 60000,
    };
    const path = `/auth/archidoc/callback?state=${session.pending.state}&code=code`;
    const result = await f.request(path, { headers });
    assert.equal(result.status, 303);
    assert.equal(
      result.headers.get("location"),
      ORIGIN + "/archidoc-pilot?archidocAuth=failed",
    );
    assert.equal(f.store.rows.get(id)!.pending, undefined);
    assert.equal(calls, 0);
  } finally {
    await f.close();
  }
});
test("production approved browser grant reads rooms only after fresh approved introspection", async () => {
  let calls = 0;
  const f = await fixture(async (url, init) => {
    calls++;
    if (url.endsWith("/introspect")) return json(identity());
    assert.equal(url, "https://archiouvro.com/api/ouvro/projects/p/rooms");
    assert.deepEqual(init.headers, {
      Authorization: "Bearer access",
      "X-OUVRO-API-Key": "fixture-integration",
    });
    return json({ projectId: "p", rooms: [] });
  });
  try {
    const { headers } = f.seed();
    assert.deepEqual(
      await (await f.request("/project-rooms?projectId=p", { headers })).json(),
      { projectId: "p", rooms: [] },
    );
    assert.equal(calls, 2);
  } finally {
    await f.close();
  }
});
test("development discovery must match canonical issuer and every pinned development endpoint", async () => {
  const dev = { ...config, profile: "development" as const };
  for (const bad of [
    metadata("https://archiouvro.com"),
    { ...metadata(ARCHIDOC_DEV_ORIGIN), issuer: ARCHIDOC_DEV_ORIGIN },
    {
      ...metadata(ARCHIDOC_DEV_ORIGIN),
      token_endpoint: "https://archiouvro.com/oauth/token",
    },
  ]) {
    const urls: string[] = [];
    const protocol = new Protocol(dev, async (url) => {
      urls.push(url);
      return json(bad);
    });
    await assert.rejects(
      protocol.tokens({ grant_type: "refresh_token" }),
      /OAUTH_DISCOVERY_INVALID/,
    );
    assert.deepEqual(urls, [
      `${ARCHIDOC_DEV_ORIGIN}/.well-known/oauth-authorization-server`,
    ]);
  }
  const urls: string[] = [];
  const protocol = new Protocol(dev, async (url) => {
    urls.push(url);
    return json(
      url.endsWith("/oauth/token") ? tokens : metadata(ARCHIDOC_DEV_ORIGIN),
    );
  });
  await protocol.tokens({ grant_type: "refresh_token" });
  assert.deepEqual(urls, [
    `${ARCHIDOC_DEV_ORIGIN}/.well-known/oauth-authorization-server`,
    `${ARCHIDOC_DEV_ORIGIN}/oauth/token`,
  ]);
});
test("development web start uses pinned callback and rejects production session", async () => {
  const store = new MemoryStore();
  const app = express();
  app.use(express.json());
  const dev = { ...config, profile: "development" as const };
  app.use(
    "/api",
    createOAuthRouter({
      config: () => dev,
      store,
      transport: async (url) => {
        assert.equal(
          url,
          `${ARCHIDOC_DEV_ORIGIN}/.well-known/oauth-authorization-server`,
        );
        return json(metadata(ARCHIDOC_DEV_ORIGIN));
      },
    }),
  );
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
    const id = randomBytes(32).toString("base64url");
    const session: Session = {
      profile: "production",
      credential: randomBytes(32).toString("base64url"),
      csrf: "csrf",
      expires: Date.now() + 600000,
      grants: {},
    };
    store.rows.set(id, session);
    const headers = {
      Cookie: `__Host-ouvro=${id}.${session.credential}`,
      Origin: OUVRO_DEV_ORIGIN,
      "X-CSRF-Token": "csrf",
      "Content-Type": "application/json",
    };
    const post = () =>
      fetch(`${base}/auth/archidoc/start`, {
        method: "POST",
        headers,
        body: '{"projectId":"p"}',
      });
    assert.equal((await post()).status, 401);
    session.profile = "development";
    const result = await post();
    assert.equal(result.status, 200);
    const url = new URL((await result.json()).authorizationUrl);
    assert.equal(url.origin, ARCHIDOC_DEV_ORIGIN);
    assert.equal(url.searchParams.get("redirect_uri"), ARCHIDOC_DEV_CALLBACK);
    assert.equal(url.searchParams.get("resource"), AUDIENCE);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test("encrypted payload rejects row swaps and tampering, never contains credentials", () => {
  const value: Session = {
    profile: "production",
    credential: "test",
    csrf: "secret",
    expires: Date.now(),
    grants: {
      p: {
        access: "private-access",
        refresh: "private-refresh",
        subject: "u",
        expires: 1,
      },
    },
  };
  const encrypted = seal(value, "id", config.key);
  assert.ok(!encrypted.includes("private"));
  assert.deepEqual(unseal(encrypted, "id", config.key), value);
  assert.throws(() => unseal(encrypted, "other", config.key));
  const tampered = Buffer.from(encrypted, "base64");
  tampered[15] ^= 1;
  assert.throws(() => unseal(tampered.toString("base64"), "id", config.key));
});
test("disabled status does not initialize persistence or call issuer", async () => {
  const f = await fixture(async () => {
    throw new Error("must not call");
  }, false);
  try {
    assert.deepEqual(
      await (await f.request("/auth/archidoc/status?projectId=p")).json(),
      { enabled: false, connected: false },
    );
    for (const [path, method] of [
      ["/auth/archidoc/start", "POST"],
      ["/auth/archidoc/callback", "GET"],
      ["/auth/archidoc/logout", "POST"],
      ["/project-rooms?projectId=p", "GET"],
    ]) {
      const result = await f.request(path, { method });
      assert.equal(result.status, 503);
      assert.equal(result.headers.get("cache-control"), "no-store");
    }
    assert.equal(f.store.calls, 0);
  } finally {
    await f.close();
  }
});
test("browser bootstrap and CSRF/origin/body protections", async () => {
  const f = await fixture(async () => {
    throw new Error("no issuer call");
  });
  try {
    const status = await f.request("/auth/archidoc/status?projectId=p");
    const cookie = status.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);
    const data = await status.json();
    assert.equal(data.connected, false);
    assert.ok(data.csrfToken);
    const { headers } = f.seed();
    for (const changes of [
      { Origin: "https://evil.example" },
      { "X-CSRF-Token": "wrong" },
    ]) {
      assert.equal(
        (
          await f.request("/auth/archidoc/start", {
            method: "POST",
            headers: { ...headers, ...changes },
            body: '{"projectId":"p"}',
          })
        ).status,
        403,
      );
    }
    for (const body of [
      '{"projectId":"p","projectId":"q"}',
      '{"projectId":"p","returnUrl":"https://evil.example"}',
      '{"projectId":["p"]}',
    ]) {
      assert.equal(
        (
          await f.request("/auth/archidoc/start", {
            method: "POST",
            headers,
            body,
          })
        ).status,
        400,
      );
    }
  } finally {
    await f.close();
  }
});
test("PKCE callback one-time browser binding, exact redirect, regenerated session", async () => {
  let exchanges = 0;
  let verifier = "";
  const f = await fixture(async (url, init) => {
    assert.equal(init.redirect, "error");
    assert.ok((init.headers as any).Authorization.startsWith("Basic "));
    const form = new URLSearchParams(init.body as string);
    if (url.endsWith("/token")) {
      exchanges++;
      verifier = form.get("code_verifier")!;
      assert.equal(form.get("redirect_uri"), CALLBACK);
      assert.equal(form.get("code"), "the-code");
      return json(tokens);
    }
    if (url.endsWith("/introspect")) return json(identity());
    return new Response(null, { status: 200 });
  });
  try {
    const { id, headers } = f.seed();
    const started = await (
      await f.request("/auth/archidoc/start", {
        method: "POST",
        headers,
        body: '{"projectId":"p"}',
      })
    ).json();
    const auth = new URL(started.authorizationUrl);
    assert.equal(auth.origin, "https://archiouvro.com");
    assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
    const path = `/auth/archidoc/callback?state=${auth.searchParams.get("state")}&code=the-code&iss=https%3A%2F%2Farchiouvro.com`;
    assert.equal((await f.request(path)).status, 401);
    const other = f.seed();
    assert.equal(
      (await f.request(path, { headers: other.headers })).status,
      400,
    );
    const callback = await f.request(path, { headers });
    assert.equal(callback.status, 303);
    assert.equal(
      callback.headers.get("location"),
      ORIGIN + "/archidoc-pilot?archidocAuth=connected",
    );
    assert.equal(
      createHash("sha256").update(verifier).digest("base64url"),
      auth.searchParams.get("code_challenge"),
    );
    assert.ok(f.store.rows.has(id));
    assert.notEqual(
      callback.headers.get("set-cookie")?.split(";")[0],
      headers.Cookie,
    );
    assert.equal((await f.request(path, { headers })).status, 401);
    assert.equal(exchanges, 1);
  } finally {
    await f.close();
  }
});
test("denial consumes state, expired/replayed/duplicate callbacks never exchange", async () => {
  let calls = 0;
  const f = await fixture(async () => {
    calls++;
    throw new Error("unexpected");
  });
  try {
    const { id, headers, session } = f.seed();
    session.pending = {
      state: "a".repeat(43),
      verifier: "b".repeat(43),
      expires: Date.now() + 60000,
      project: "p",
    };
    const url = `/auth/archidoc/callback?state=${session.pending.state}&error=access_denied`;
    assert.equal(
      (await f.request(url + "&error=access_denied", { headers })).status,
      400,
    );
    assert.equal((await f.request(url, { headers })).status, 303);
    assert.equal((await f.request(url, { headers })).status, 400);
    f.store.rows.get(id)!.pending = { ...session.pending, expires: 1 };
    assert.equal((await f.request(url, { headers })).status, 400);
    assert.equal(calls, 0);
  } finally {
    await f.close();
  }
});
test("callback issuer must exactly match canonical identity and cannot be duplicated", async () => {
  let calls = 0;
  const f = await fixture(async () => {
    calls++;
    throw new Error("unexpected exchange");
  });
  try {
    const { headers, session } = f.seed();
    session.pending = {
      state: "a".repeat(43),
      verifier: "b".repeat(43),
      expires: Date.now() + 60000,
      project: "p",
    };
    const base = `/auth/archidoc/callback?state=${session.pending.state}&error=access_denied`;
    for (const suffix of [
      "&iss=https%3A%2F%2Fevil.example",
      "&iss=" + encodeURIComponent(ARCHIDOC_DEV_ORIGIN),
      "&iss=https%3A%2F%2Farchiouvro.com%2F",
      "&iss=",
      "&iss=https%3A%2F%2Farchiouvro.com&iss=https%3A%2F%2Farchiouvro.com",
    ]) {
      assert.equal((await f.request(base + suffix, { headers })).status, 400);
      assert.ok(session.pending);
    }
    const denial = await f.request(base + "&iss=https%3A%2F%2Farchiouvro.com", {
      headers,
    });
    assert.equal(denial.status, 303);
    assert.equal(
      denial.headers.get("location"),
      ORIGIN + "/archidoc-pilot?archidocAuth=denied",
    );
    assert.equal(calls, 0);
  } finally {
    await f.close();
  }
});
test("production native room bootstrap exposes only the pinned project", async () => {
  const f = await fixture(async () => {
    throw new Error("bootstrap must not contact ARCHIDOC");
  });
  try {
    const r = await f.request("/auth/archidoc/native-rooms");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), { enabled: true, projectId: "p" });
    assert.equal(f.store.calls, 0);
    assert.equal(
      (await f.request("/auth/archidoc/native-rooms?projectId=q")).status,
      400,
    );
  } finally {
    await f.close();
  }
  const disabled = await fixture(async () => json({}), false);
  try {
    assert.deepEqual(
      await (await disabled.request("/auth/archidoc/native-rooms")).json(),
      { enabled: false },
    );
  } finally {
    await disabled.close();
  }
});

test("production native reads require pinned identity and never use browser cookies", async () => {
  for (const patch of [
    {},
    { sub: "other-account" },
    { client_id: "ouvro-web" },
    { project_ids: ["q"] },
    { scope: "ouvro:captures:write" },
    { active: false },
    { exp: 1 },
  ]) {
    let reads = 0;
    const f = await fixture(async (url, init) => {
      if (url.endsWith("/introspect"))
        return json({ ...identity("ouvro-expo-go"), ...patch });
      reads++;
      assert.equal(url, "https://archiouvro.com/api/ouvro/projects/p/rooms");
      assert.deepEqual(init.headers, {
        Authorization: "Bearer native-read",
        "X-OUVRO-API-Key": config.integrationKey,
      });
      return json({
        projectId: "p",
        rooms: [{ reference: "SALON", name: "", floor: "", roomNumber: "" }],
      });
    });
    try {
      const allowed = Object.keys(patch).length === 0;
      const headers = {
        Authorization: "Bearer native-read",
        Cookie: "untrusted=x",
      };
      const r = await f.request("/project-rooms?projectId=p", { headers });
      assert.equal(r.status === 200, allowed);
      assert.equal(reads, allowed ? 1 : 0);
      const status = await f.request("/auth/archidoc/status?projectId=p", {
        headers,
      });
      assert.equal(status.status === 200, allowed);
      if (allowed) {
        const body = await status.json();
        assert.equal(body.connected, true);
        assert.equal(body.projectId, "p");
        assert.equal(body.subject, "user");
        assert.equal(body.csrfToken, undefined);
      }
      assert.equal(f.store.calls, 0);
      assert.equal(
        (await f.request("/project-rooms?projectId=q", { headers })).status,
        403,
      );
      assert.equal(
        (await f.request("/auth/archidoc/pilot", { headers })).status,
        403,
      );
      assert.equal(
        (await f.request("/auth/archidoc/start", { method: "POST", headers }))
          .status,
        403,
      );
    } finally {
      await f.close();
    }
  }
});

test("native authenticated identity and rooms enforce exact introspection each request", async () => {
  let introspections = 0,
    reads = 0;
  const f = await fixture(
    async (url, init) => {
      if (url.endsWith("/introspect")) {
        introspections++;
        return json(identity("ouvro-expo-go"));
      }
      reads++;
      assert.equal(url, `${ARCHIDOC_DEV_ORIGIN}/api/ouvro/projects/p/rooms`);
      assert.deepEqual(init.headers, {
        Authorization: "Bearer native-access",
        "X-OUVRO-API-Key": config.integrationKey,
      });
      return json({
        projectId: "p",
        rooms: [
          { reference: "R.01", name: "Room", floor: "R", roomNumber: "01" },
        ],
      });
    },
    true,
    true,
  );
  try {
    const headers = {
      Authorization: "Bearer native-access",
      Cookie: "connect.sid=untrusted",
    };
    const status = await (
      await f.request("/auth/archidoc/status?projectId=p", { headers })
    ).json();
    assert.equal(status.subject, "user");
    assert.equal(status.csrfToken, undefined);
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await f.request("/project-rooms?projectId=p", { headers })).status,
        200,
      );
    assert.equal(introspections, 3);
    assert.equal(reads, 2);
    assert.equal(f.store.calls, 0);
    assert.equal(
      (await f.request("/auth/archidoc/logout", { method: "POST", headers }))
        .status,
      400,
    );
  } finally {
    await f.close();
  }
});
test("native rejection matrix never reaches rooms or cookie fallback", async () => {
  for (const patch of [
    { active: false },
    { client_id: "ouvro-web" },
    { aud: "wrong" },
    { sub: "" },
    { project_ids: ["p", "q"] },
    { project_ids: ["q"] },
    { scope: "other" },
    { exp: 1 },
    { exp: "99999999999" },
    { iat: "invalid" },
  ]) {
    let calls = 0;
    const f = await fixture(
      async (url) => {
        calls++;
        assert.ok(url.endsWith("/introspect"));
        return json({ ...identity("ouvro-expo-go"), ...patch });
      },
      true,
      true,
    );
    try {
      const web = f.seed();
      const response = await f.request("/project-rooms?projectId=p", {
        headers: { ...web.headers, Authorization: "Bearer native-access" },
      });
      assert.ok([401, 403].includes(response.status));
      assert.equal(calls, 1);
    } finally {
      await f.close();
    }
  }
});
test("refresh is serialized and replacement durable before use; logout cannot resurrect", async () => {
  let refreshes = 0,
    releases!: () => void,
    started!: () => void;
  const blocked = new Promise<void>((r) => {
    releases = r;
  });
  const start = new Promise<void>((r) => {
    started = r;
  });
  const f = await fixture(async (url) => {
    if (url.endsWith("/token")) {
      refreshes++;
      started();
      await blocked;
      return json(tokens);
    }
    if (url.endsWith("/introspect")) return json(identity());
    if (url.endsWith("/revoke")) return new Response(null, { status: 200 });
    if (refreshes === 0) return json({ error: "invalid_token" }, 401);
    return json({ projectId: "p", rooms: [] });
  });
  try {
    const { id, headers, session } = f.seed();
    session.grants.p.expires = 1;
    const first = f.request("/project-rooms?projectId=p", { headers });
    await start;
    assert.equal(
      f.store.rows.get(id)!.grants.p,
      undefined,
      "durable tombstone before outbound refresh",
    );
    const second = f.request("/project-rooms?projectId=p", { headers });
    const logout = f.request("/auth/archidoc/logout", {
      method: "POST",
      headers,
      body: "{}",
    });
    releases();
    assert.equal((await first).status, 200);
    assert.ok([200, 401].includes((await second).status));
    assert.equal((await logout).status, 200);
    assert.equal(refreshes, 1);
    assert.equal(f.store.rows.has(id), false);
  } finally {
    releases();
    await f.close();
  }
});
test("uncertain/invalid_grant refresh never retries old token", async () => {
  for (const uncertain of [true, false]) {
    let refreshes = 0;
    const f = await fixture(async (url) => {
      if (url.endsWith("/introspect")) return json(identity());
      if (url.endsWith("/rooms")) return json({ error: "invalid_token" }, 401);
      assert.ok(url.endsWith("/token"));
      refreshes++;
      if (uncertain) throw new Error("timeout sensitive credentials");
      return json({ error: "invalid_grant" }, 400);
    });
    try {
      const { id, headers, session } = f.seed();
      session.grants.p.expires = 1;
      const first = await f.request("/project-rooms?projectId=p", { headers });
      assert.equal(first.status, uncertain ? 503 : 400);
      assert.ok(!(await first.text()).includes("sensitive"));
      assert.equal(f.store.rows.get(id)!.grants.p, undefined);
      assert.equal(
        (await f.request("/project-rooms?projectId=p", { headers })).status,
        401,
      );
      assert.equal(refreshes, 1);
    } finally {
      await f.close();
    }
  }
});
test("pilot recovery is room-only, same-project, durable, and logged separately", async () => {
  let reads = 0;
  let refreshes = 0;
  const f = await fixture(async (url, init) => {
    if (url.endsWith("/introspect")) return json(identity());
    if (url.endsWith("/token")) {
      refreshes++;
      assert.equal(
        new URLSearchParams(init.body as string).get("grant_type"),
        "refresh_token",
      );
      assert.equal([...f.store.rows.values()][0].grants.p, undefined);
      return json({ ...tokens, access_token: "replacement-private-access" });
    }
    assert.equal(url, "https://archiouvro.com/api/ouvro/projects/p/rooms");
    reads++;
    assert.equal(
      (init.headers as Record<string, string>).Authorization,
      reads === 1 ? "Bearer access" : "Bearer replacement-private-access",
    );
    return reads === 2
      ? json({ projectId: "p", rooms: [] })
      : json({ error: "invalid_token" }, 401);
  });
  try {
    const { id, session, headers } = f.seed();
    session.grants.p.expires = 1;
    // Expiry alone cannot spend recovery on the pilot's pre-read check.
    assert.equal(
      (await f.request("/auth/archidoc/pilot", { headers })).status,
      200,
    );
    assert.equal(refreshes, 0);
    assert.equal(
      (await f.request("/project-rooms?projectId=p", { headers })).status,
      200,
    );
    assert.equal(refreshes, 1);
    assert.equal(reads, 2);
    assert.equal(f.store.rows.get(id)!.grants.p.pilotRoomRecoveryUsed, true);
    assert.deepEqual(
      f.roomEvents.map(({ event, outcome, httpStatus }) => [
        event,
        outcome,
        httpStatus,
      ]),
      [
        ["room_initial_read", "started", undefined],
        ["room_initial_read", "failed", 401],
        ["room_token_refresh", "started", undefined],
        ["room_token_refresh", "succeeded", 200],
        ["room_repeat_read", "started", undefined],
        ["room_repeat_read", "succeeded", 200],
      ],
    );
    assert.equal(new Set(f.roomEvents.map((e) => e.requestId)).size, 1);
    const log = JSON.stringify(f.roomEvents);
    for (const secret of [
      "replacement-private-access",
      session.credential,
      session.csrf,
      "https://",
    ])
      assert.ok(!log.includes(secret));
    for (const event of f.roomEvents) {
      assert.ok(Number.isFinite(Date.parse(event.timestamp)));
      assert.ok(
        Object.keys(event).every((key) =>
          [
            "requestId",
            "timestamp",
            "event",
            "outcome",
            "httpStatus",
            "category",
          ].includes(key),
        ),
      );
    }
    // Simulate encrypted reload: recovery allowance must not reset with a new request.
    f.store.rows.set(
      id,
      unseal(seal(f.store.rows.get(id)!, id, config.key), id, config.key),
    );
    assert.equal(
      (await f.request("/project-rooms?projectId=p", { headers })).status,
      401,
    );
    assert.equal(refreshes, 1);
    assert.equal(reads, 3);
  } finally {
    await f.close();
  }
});

test("pilot never refreshes for rejected introspection, including locally expired grants", async () => {
  for (const path of [
    "/auth/archidoc/pilot",
    "/auth/archidoc/status?projectId=p",
    "/project-rooms?projectId=p",
  ]) {
    let calls = 0;
    const f = await fixture(async (url) => {
      calls++;
      assert.ok(url.endsWith("/introspect"));
      return json({ active: false });
    });
    try {
      const { session, headers } = f.seed();
      session.grants.p.expires = 1;
      assert.equal((await f.request(path, { headers })).status, 401);
      assert.equal(calls, 1);
      assert.deepEqual(f.roomEvents, []);
    } finally {
      await f.close();
    }
  }
});

test("pilot does not recover non-invalid-token room errors or malformed room data", async () => {
  for (const status of [200, 403, 429, 503]) {
    let reads = 0;
    const f = await fixture(async (url) => {
      if (url.endsWith("/introspect")) return json(identity());
      assert.ok(url.endsWith("/rooms"));
      reads++;
      return json(
        status === 200 ? { rooms: "invalid" } : { error: "ROOMS_READ_FAILED" },
        status,
      );
    });
    try {
      const { headers } = f.seed();
      assert.equal(
        (await f.request("/project-rooms?projectId=p", { headers })).status,
        status === 200 ? 502 : status,
      );
      assert.equal(reads, 1);
      assert.deepEqual(
        f.roomEvents.map((e) => e.event),
        ["room_initial_read", "room_initial_read"],
      );
      assert.equal(f.roomEvents[1].outcome, "failed");
    } finally {
      await f.close();
    }
  }
});

test("pilot stops after failed recovery or failed repeat with no third read", async () => {
  for (const failure of ["refresh", "repeat", "network"] as const) {
    let refreshes = 0;
    let reads = 0;
    const f = await fixture(async (url) => {
      if (url.endsWith("/introspect")) return json(identity());
      if (url.endsWith("/token")) {
        refreshes++;
        if (failure === "refresh") return json({ error: "invalid_grant" }, 400);
        return json(tokens);
      }
      assert.ok(url.endsWith("/rooms"));
      reads++;
      if (failure === "network" && reads === 2)
        throw new Error("private transport details");
      return json({ error: "invalid_token" }, 401);
    });
    try {
      const { headers } = f.seed();
      const result = await f.request("/project-rooms?projectId=p", { headers });
      assert.equal(
        result.status,
        failure === "refresh" ? 400 : failure === "network" ? 503 : 401,
      );
      assert.equal(refreshes, 1);
      assert.equal(reads, failure === "refresh" ? 1 : 2);
      assert.equal(f.roomEvents.at(-1)!.outcome, "failed");
      assert.equal(
        f.roomEvents.at(-1)!.event,
        failure === "refresh" ? "room_token_refresh" : "room_repeat_read",
      );
      assert.ok(!JSON.stringify(f.roomEvents).includes("private"));
    } finally {
      await f.close();
    }
  }
});
test("logout revokes only current browser's projects; local clearing survives failed revoke", async () => {
  const revoked: string[] = [];
  const f = await fixture(async (url, init) => {
    if (url.endsWith("/revoke"))
      revoked.push(new URLSearchParams(init.body as string).get("token")!);
    throw new Error("offline");
  });
  try {
    const a = f.seed(),
      b = f.seed();
    a.session.grants.q = { ...a.session.grants.p, refresh: "refresh-q" };
    const response = await f.request("/auth/archidoc/logout", {
      method: "POST",
      headers: a.headers,
      body: "{}",
    });
    assert.deepEqual(await response.json(), { revocationConfirmed: false });
    assert.deepEqual(revoked, ["refresh", "access", "refresh-q", "access"]);
    assert.equal(f.store.rows.has(a.id), false);
    assert.equal(f.store.rows.has(b.id), true);
  } finally {
    await f.close();
  }
});
test("production logout proves previous access inactive, not merely revocation acknowledged", async () => {
  for (const scenario of [
    "inactive",
    "active",
    "malformed",
    "unavailable",
    "revoke-failed",
  ] as const) {
    const calls: {
      url: string;
      headers: RequestInit["headers"];
      form: URLSearchParams;
      removed: boolean;
    }[] = [];
    const f = await fixture(async (url, init) => {
      calls.push({
        url,
        headers: init.headers,
        form: new URLSearchParams(init.body as string),
        removed: f.store.rows.size === 0,
      });
      if (url.endsWith("/revoke")) {
        if (scenario === "revoke-failed")
          throw new Error("private revocation detail");
        return new Response(null, { status: 200 });
      }
      if (scenario === "unavailable")
        throw new Error("private introspection detail");
      return json(
        scenario === "malformed"
          ? { active: "false" }
          : { active: scenario === "active" },
      );
    });
    try {
      const { headers } = f.seed();
      const result = await f.request("/auth/archidoc/logout", {
        method: "POST",
        headers,
        body: "{}",
      });
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), {
        revocationConfirmed: scenario === "inactive",
      });
      assert.equal(f.store.rows.size, 0);
      assert.equal(calls.length, 3);
      assert.ok(calls.every((call) => call.removed));
      assert.ok(calls[2].url.endsWith("/oauth/introspect"));
      assert.equal(calls[2].form.get("token"), "access");
      assert.equal(calls[2].form.get("token_type_hint"), "access_token");
      assert.match(
        (calls[2].headers as Record<string, string>).Authorization,
        /^Basic /,
      );
      assert.equal(calls[0].form.get("token_type_hint"), "refresh_token");
      assert.equal(calls[1].form.get("token_type_hint"), "access_token");
    } finally {
      await f.close();
    }
  }
});
test("development logout keeps original revoke-only acknowledgement contract", async () => {
  const calls: string[] = [];
  const f = await fixture(
    async (url) => {
      calls.push(url);
      return new Response(null, { status: 200 });
    },
    true,
    true,
  );
  try {
    const { headers } = f.seed();
    const response = await f.request("/auth/archidoc/logout", {
      method: "POST",
      headers: { ...headers, Origin: OUVRO_DEV_ORIGIN },
      body: "{}",
    });
    assert.deepEqual(await response.json(), { revocationConfirmed: true });
    assert.deepEqual(calls, [`${ARCHIDOC_DEV_ORIGIN}/oauth/revoke`]);
  } finally {
    await f.close();
  }
});
test("room permission/config failures preserved without body leakage or refresh loops", async () => {
  for (const [status, error] of [
    [403, "PROJECT_FORBIDDEN"],
    [404, "PROJECT_NOT_FOUND"],
    [500, "ROOMS_READ_FAILED"],
    [401, "INVALID_INTEGRATION_CREDENTIAL"],
    [429, "rate_limited"],
  ] as const) {
    let calls = 0;
    const f = await fixture(
      async (url) => {
        calls++;
        if (url.endsWith("/introspect")) return json(identity("ouvro-expo-go"));
        return json({ error, message: "secret upstream detail" }, status);
      },
      true,
      true,
    );
    try {
      const result = await f.request("/project-rooms?projectId=p", {
        headers: { Authorization: "Bearer access" },
      });
      assert.equal(result.status, status);
      assert.deepEqual(await result.json(), { error });
      assert.equal(calls, 2);
    } finally {
      await f.close();
    }
  }
});
test("callback racing logout cannot resurrect newly issued credentials", async () => {
  let release!: () => void, started!: () => void;
  const blocked = new Promise<void>((r) => {
    release = r;
  });
  const start = new Promise<void>((r) => {
    started = r;
  });
  const revoked: string[] = [];
  const f = await fixture(async (url, init) => {
    if (url.endsWith("/token")) {
      started();
      await blocked;
      return json(tokens);
    }
    if (url.endsWith("/introspect")) return json(identity());
    revoked.push(new URLSearchParams(init.body as string).get("token")!);
    return new Response(null, { status: 200 });
  });
  try {
    const { headers, session, id } = f.seed();
    session.grants = {};
    session.pending = {
      state: "a".repeat(43),
      verifier: "b".repeat(43),
      project: "p",
      expires: Date.now() + 60000,
    };
    const callback = f.request(
      `/auth/archidoc/callback?state=${session.pending.state}&code=code`,
      { headers },
    );
    await start;
    const logout = f.request("/auth/archidoc/logout", {
      method: "POST",
      headers,
      body: "{}",
    });
    release();
    const completed = await callback;
    assert.equal(completed.status, 303);
    assert.equal((await logout).status, 200);
    assert.equal(f.store.rows.has(id), false);
    const staleCookie = completed.headers.get("set-cookie")!.split(";")[0];
    assert.equal(
      (
        await f.request("/project-rooms?projectId=p", {
          headers: { Cookie: staleCookie },
        })
      ).status,
      401,
    );
    assert.deepEqual(revoked, ["refresh", "access"]);
  } finally {
    release();
    await f.close();
  }
});
test("one invalid-token retry, no refresh loops or changing refresh identity", async () => {
  for (const wrongIdentity of [false, true]) {
    let refreshes = 0,
      introspections = 0,
      rooms = 0;
    const f = await fixture(async (url) => {
      if (url.endsWith("/token")) {
        refreshes++;
        return json(tokens);
      }
      if (url.endsWith("/introspect")) {
        introspections++;
        return json({
          ...identity(),
          ...(wrongIdentity && refreshes ? { sub: "other" } : {}),
        });
      }
      if (url.endsWith("/revoke")) return new Response(null, { status: 200 });
      rooms++;
      return json({ error: "invalid_token" }, 401);
    });
    try {
      const { headers, id } = f.seed();
      assert.equal(
        (await f.request("/project-rooms?projectId=p", { headers })).status,
        401,
      );
      assert.equal(refreshes, 1);
      assert.equal(rooms, wrongIdentity ? 1 : 2);
      assert.equal(f.store.rows.get(id)!.grants.p, undefined);
      assert.ok(introspections >= 2);
    } finally {
      await f.close();
    }
  }
});
test("replacement persistence failure prevents using newly rotated access token", async () => {
  let roomCalls = 0,
    refreshes = 0;
  const f = await fixture(async (url) => {
    if (url.endsWith("/token")) {
      refreshes++;
      return json(tokens);
    }
    if (url.endsWith("/introspect")) return json(identity());
    roomCalls++;
    if (roomCalls === 1) return json({ error: "invalid_token" }, 401);
    throw new Error("must not use unpersisted token");
  });
  try {
    const { headers, session, id } = f.seed();
    session.grants.p.expires = 1;
    const original = f.store.lock.bind(f.store);
    f.store.lock = (key, fn) =>
      original(key, (locked) =>
        fn({
          ...locked,
          save: async (value) => {
            if (value.grants.p) throw new Error("database failed");
            await locked.save(value);
          },
        }),
      );
    assert.equal(
      (await f.request("/project-rooms?projectId=p", { headers })).status,
      503,
    );
    assert.equal(f.store.rows.get(id)!.grants.p, undefined);
    assert.equal(refreshes, 1);
    assert.equal(roomCalls, 1);
  } finally {
    await f.close();
  }
});
test("malformed/duplicate queries, malformed bearer and forged cookie fail closed", async () => {
  let calls = 0;
  const f = await fixture(async () => {
    calls++;
    throw new Error("unexpected");
  });
  try {
    for (const path of [
      "/project-rooms?projectId=p&projectId=q",
      "/project-rooms?projectId=p&token=private",
      "/project-rooms",
      "/project-rooms?projectId=%00",
    ]) {
      assert.ok(
        [400, 403].includes(
          (
            await f.request(path, {
              headers: { Authorization: "Bearer access" },
            })
          ).status,
        ),
      );
    }
    assert.equal(
      (
        await f.request("/project-rooms?projectId=p", {
          headers: { Authorization: "Basic invalid" },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await f.request("/project-rooms?projectId=p", {
          headers: { Cookie: "__Host-ouvro=forged" },
        })
      ).status,
      400,
    );
    assert.equal(calls, 0);
  } finally {
    await f.close();
  }
});
test("session-only status bootstraps CSRF and enables logout without project or valid grant", async () => {
  let upstreamCalls = 0;
  const f = await fixture(async (url) => {
    upstreamCalls++;
    if (url.endsWith("/introspect")) return json({ active: false });
    assert.ok(
      url.endsWith("/revoke"),
      "bootstrap must not introspect or refresh",
    );
    return new Response(null, { status: 200 });
  });
  try {
    const fresh = await f.request("/auth/archidoc/status");
    assert.equal(fresh.status, 200);
    assert.ok(fresh.headers.get("set-cookie"));
    const freshBody = await fresh.json();
    assert.equal(freshBody.enabled, true);
    assert.equal(freshBody.connected, false);
    assert.equal(freshBody.projectId, undefined);
    assert.ok(freshBody.csrfToken);
    const { id, session, headers } = f.seed();
    session.grants.p.expires = 1;
    const status = await f.request("/auth/archidoc/status", { headers });
    assert.deepEqual(await status.json(), {
      enabled: true,
      connected: false,
      csrfToken: session.csrf,
    });
    assert.equal(upstreamCalls, 0);
    assert.equal(
      (
        await f.request("/auth/archidoc/status", {
          headers: { Authorization: "Bearer native" },
        })
      ).status,
      403,
    );
    const logout = await f.request("/auth/archidoc/logout", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.deepEqual(await logout.json(), { revocationConfirmed: true });
    assert.equal(f.store.rows.has(id), false);
    assert.equal(upstreamCalls, 3);
  } finally {
    await f.close();
  }
});
test("web service-credential rejection retains grant and never triggers reactive refresh", async () => {
  for (const [status, code] of [
    [401, "INVALID_INTEGRATION_CREDENTIAL"],
    [503, "INTEGRATION_NOT_CONFIGURED"],
  ] as const) {
    let refreshes = 0;
    const f = await fixture(async (url) => {
      if (url.endsWith("/token")) {
        refreshes++;
        return json(tokens);
      }
      if (url.endsWith("/introspect")) return json(identity());
      return json({ error: code }, status);
    });
    try {
      const { id, headers } = f.seed();
      const before = structuredClone(f.store.rows.get(id)!.grants.p);
      const response = await f.request("/project-rooms?projectId=p", {
        headers,
      });
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { error: code });
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(f.store.rows.get(id)!.grants.p, before);
      assert.equal(refreshes, 0);
    } finally {
      await f.close();
    }
  }
});
test("validated callbacks always clean URL with safe outcome, including storage failures", async () => {
  for (const scenario of [
    "denied",
    "authorization-error",
    "token-error",
    "introspection-error",
    "consume-storage-error",
    "credential-storage-error",
  ] as const) {
    let tokenCalls = 0;
    const f = await fixture(async (url) => {
      if (url.endsWith("/token")) {
        tokenCalls++;
        if (scenario === "token-error")
          throw new Error("secret-exchange-detail");
        return json(tokens);
      }
      if (url.endsWith("/introspect")) {
        if (scenario === "introspection-error") return json({ active: false });
        return json(identity());
      }
      return new Response(null, { status: 200 });
    });
    try {
      const { headers, session } = f.seed();
      session.grants = {};
      session.pending = {
        state: "a".repeat(43),
        verifier: "b".repeat(43),
        project: "p",
        expires: Date.now() + 60000,
      };
      if (scenario.endsWith("storage-error")) {
        const original = f.store.lock.bind(f.store);
        f.store.lock = (key, fn) =>
          original(key, (locked) =>
            fn({
              ...locked,
              save: async (value) => {
                if (scenario === "consume-storage-error" || value.grants.p)
                  throw new Error("secret-storage-detail");
                await locked.save(value);
              },
            }),
          );
      }
      const resultParam =
        scenario === "denied"
          ? "error=access_denied"
          : scenario === "authorization-error"
            ? "error=temporarily_unavailable"
            : "code=private-code";
      const response = await f.request(
        `/auth/archidoc/callback?state=${session.pending.state}&${resultParam}`,
        { headers },
      );
      assert.equal(response.status, 303);
      assert.equal(
        response.headers.get("location"),
        `${ORIGIN}/archidoc-pilot?archidocAuth=${scenario === "denied" ? "denied" : "failed"}`,
      );
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(await response.text(), /private-code|secret-|state=/);
      if (scenario === "consume-storage-error") assert.equal(tokenCalls, 0);
    } finally {
      await f.close();
    }
  }
});
