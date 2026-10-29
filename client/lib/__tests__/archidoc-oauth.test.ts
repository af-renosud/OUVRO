import test from "node:test";
import assert from "node:assert/strict";
import { NativeOAuth, trustedBrowserUrl } from "../archidoc-oauth-protocol";
import { NORMAL_WRITE_SCOPE } from "../../../shared/normal-write-policy";
import {
  ARCHIDOC_DEV_ORIGIN,
  discoveryPaths,
  nativeDevTestEnabled,
} from "../../../shared/archidoc-oauth-profile";
import { RoomAccessCache } from "../room-access-cache";
import {
  AccessGeneration,
  WebLogoutBarrier,
  WEB_LOGOUT_KEY,
  consumeAuthOutcome,
  isUserGrantDenial,
  prepareWebConnection,
} from "../auth-access-policy";

test("native development entry requires both exact development flags and a native platform", () => {
  assert.equal(nativeDevTestEnabled("development", "true", "ios"), true);
  assert.equal(nativeDevTestEnabled("development", "true", "android"), true);
  for (const [env, flag, platform] of [
    ["production", "true", "ios"],
    ["development", "false", "ios"],
    ["development", "TRUE", "ios"],
    ["development", "true", "web"],
  ])
    assert.equal(nativeDevTestEnabled(env, flag, platform), false);
});

const token = {
  access_token: "opaque-access",
  refresh_token: "opaque-refresh",
  token_type: "Bearer",
  scope: "ouvro:rooms:read",
  expires_in: 600,
};
const device = {
  device_code: "private-device",
  user_code: "TEST-CODE",
  verification_uri: "https://archiouvro.com/oauth/device",
  verification_uri_complete:
    "https://archiouvro.com/oauth/device?user_code=TEST-CODE",
  expires_in: 600,
  interval: 5,
};
const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const metadata = (origin: string) => ({
  issuer: "https://archiouvro.com",
  ...Object.fromEntries(
    Object.entries(discoveryPaths).map(([k, v]) => [k, origin + v]),
  ),
});
function fixture() {
  let now = 1000000,
    stored: string | null = null;
  let handler: (url: string, init?: RequestInit) => Promise<Response> = async (
    url,
  ) => {
    if (url.includes("/status"))
      return json({
        enabled: true,
        connected: true,
        subject: "user-a",
        projectId: new URL(url).searchParams.get("projectId"),
        expiresAt: now + 600000,
      });
    if (url.includes("device_authorization")) return json(device);
    return json(token);
  };
  const calls: { url: string; init?: RequestInit }[] = [];
  const invalidations: (string | undefined)[] = [];
  let failWrite = false;
  const oauth = new NativeOAuth({
    fetch: (async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/oauth-authorization-server"))
        return json(metadata("https://archiouvro.com"));
      calls.push({ url, init });
      return handler(url, init);
    }) as typeof fetch,
    base: () => "https://ouvro.test",
    now: () => now,
    read: async () => stored,
    write: async (value) => {
      if (failWrite) throw Error("storage");
      stored = value;
    },
    clear: async () => {
      stored = null;
    },
    invalidate: (p) => invalidations.push(p),
  });
  return {
    oauth,
    calls,
    invalidations,
    time: (ms: number) => {
      now += ms;
    },
    handler: (h: typeof handler) => {
      handler = h;
    },
    stored: () => stored,
    failWrite: () => {
      failWrite = true;
    },
    async login(p = "p1") {
      await oauth.begin(p);
      now += 5000;
      return oauth.poll(true);
    },
  };
}
test("normal write consent is explicit, scope-preserving on refresh and default-off", async () => {
  const f = fixture();
  await assert.rejects(f.oauth.begin("p1", true), /NORMAL_CONSENT_NOT_READY/);
  assert.equal(
    f.calls.some((c) => c.url.includes("device_authorization")),
    false,
  );
  f.handler(async (url) => {
    if (url.includes("/status"))
      return json({
        enabled: true,
        connected: true,
        normalConsentEnabled: true,
        normalWritesEnabled: false,
        writeConnected: true,
        subject: "user-a",
        projectId: "p1",
        expiresAt: 2_000_000,
      });
    if (url.includes("device_authorization")) return json(device);
    return json({ ...token, scope: NORMAL_WRITE_SCOPE });
  });
  await f.oauth.begin("p1", true);
  const start = f.calls.find((c) => c.url.includes("device_authorization"))!;
  assert.equal(
    new URLSearchParams(String(start.init?.body)).get("scope"),
    NORMAL_WRITE_SCOPE,
  );
  f.time(5000);
  assert.equal((await f.oauth.poll(true))?.scope, NORMAL_WRITE_SCOPE);
  assert.equal((await f.oauth.refresh("p1")).scope, NORMAL_WRITE_SCOPE);
  f.handler(async (url) =>
    url.includes("/status")
      ? json({
          enabled: true,
          connected: true,
          normalConsentEnabled: true,
          normalWritesEnabled: false,
          writeConnected: true,
          subject: "user-a",
          projectId: "p1",
          expiresAt: 2_000_000,
        })
      : json(token),
  );
  await assert.rejects(f.oauth.refresh("p1"), /INVALID_TOKEN_RESPONSE/);
  assert.equal(await f.oauth.grant("p1"), undefined);
});

test("room-only login rejects an unsolicited write-scope upgrade", async () => {
  const f = fixture();
  await f.oauth.begin("p1");
  f.handler(async () => json({ ...token, scope: NORMAL_WRITE_SCOPE }));
  f.time(5000);
  await assert.rejects(f.oauth.poll(true), /INVALID_TOKEN_RESPONSE/);
  assert.equal(await f.oauth.grant("p1"), undefined);
});

test("issuer browser URLs are constrained and duplicate parameters rejected", () => {
  for (const url of [
    "http://archiouvro.com/oauth/device",
    "https://evil.test/oauth/device",
    "https://archiouvro.com/oauth/device?device_code=secret",
    "https://archiouvro.com/oauth/device?user_code=a&user_code=b",
  ])
    assert.throws(() => trustedBrowserUrl(url, "/oauth/device"));
});
test("development verification URLs stay on pinned origin", () => {
  assert.equal(
    trustedBrowserUrl(
      `${ARCHIDOC_DEV_ORIGIN}/oauth/device?user_code=TEST`,
      "/oauth/device",
      "development",
    ),
    `${ARCHIDOC_DEV_ORIGIN}/oauth/device?user_code=TEST`,
  );
  assert.throws(
    () =>
      trustedBrowserUrl(
        device.verification_uri,
        "/oauth/device",
        "development",
      ),
    /UNTRUSTED_VERIFICATION_URL/,
  );
  assert.throws(
    () =>
      trustedBrowserUrl(
        `${ARCHIDOC_DEV_ORIGIN}/oauth/authorize`,
        "/oauth/authorize",
      ),
    /UNTRUSTED_VERIFICATION_URL/,
  );
});
test("development rejects production discovery before device issuance", async () => {
  const calls: string[] = [];
  const oauth = new NativeOAuth({
    profile: "development",
    base: () => "https://ouvro.test",
    now: () => 1000,
    read: async () => null,
    write: async () => {},
    clear: async () => {},
    invalidate: () => {},
    fetch: (async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/status")) return json({ enabled: true });
      return json(metadata("https://archiouvro.com"));
    }) as typeof fetch,
  });
  await assert.rejects(oauth.begin("p"), /OAUTH_DISCOVERY_INVALID/);
  assert.deepEqual(calls, [
    "https://ouvro.test/api/auth/archidoc/status?projectId=p",
    `${ARCHIDOC_DEV_ORIGIN}/.well-known/oauth-authorization-server`,
  ]);
});
test("development native device issuance stays on approved discovery and verification origins", async () => {
  const urls: string[] = [];
  const oauth = new NativeOAuth({
    profile: "development",
    base: () => "https://ouvro.test",
    now: () => 1000,
    read: async () => null,
    write: async () => {},
    clear: async () => {},
    invalidate: () => {},
    fetch: (async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/status")) return json({ enabled: true });
      if (url.endsWith("/.well-known/oauth-authorization-server"))
        return json(metadata(ARCHIDOC_DEV_ORIGIN));
      return json({
        ...device,
        verification_uri: `${ARCHIDOC_DEV_ORIGIN}/oauth/device`,
        verification_uri_complete: `${ARCHIDOC_DEV_ORIGIN}/oauth/device?user_code=TEST-CODE`,
      });
    }) as typeof fetch,
  });
  assert.equal(
    (await oauth.begin("p")).url,
    `${ARCHIDOC_DEV_ORIGIN}/oauth/device?user_code=TEST-CODE`,
  );
  assert.deepEqual(urls, [
    "https://ouvro.test/api/auth/archidoc/status?projectId=p",
    `${ARCHIDOC_DEV_ORIGIN}/.well-known/oauth-authorization-server`,
    `${ARCHIDOC_DEV_ORIGIN}/oauth/device_authorization`,
  ]);
});
test("native persisted grants are bound to profile and legacy raw maps are rejected", async () => {
  const grant = {
    ...token,
    subject: "user",
    projectId: "p",
    expiresAt: 2000000,
  };
  for (const stored of [
    JSON.stringify({ profile: "production", grants: { p: grant } }),
    JSON.stringify({ p: grant }),
  ]) {
    const oauth = new NativeOAuth({
      profile: "development",
      base: () => "https://ouvro.test",
      now: () => 1000,
      read: async () => stored,
      write: async () => {},
      clear: async () => {},
      invalidate: () => {},
      fetch: (async () => {
        throw Error("must not use persisted token");
      }) as typeof fetch,
    });
    await assert.rejects(oauth.grant("p"), /SECURE_STORAGE_UNAVAILABLE/);
  }
});
test("disabled backend never sends native issuance", async () => {
  const f = fixture();
  f.handler(async () => json({ enabled: false, connected: false }));
  await assert.rejects(f.oauth.begin("p1"), /ROOM_AUTH_UNAVAILABLE/);
  assert.equal(f.calls.length, 1);
});
test("polling honors foreground, minimum interval, slow_down and retry-after", async () => {
  const f = fixture();
  await f.oauth.begin("p1");
  f.handler(async () => json({ error: "slow_down" }, 400));
  await f.oauth.poll(true);
  assert.equal(f.calls.length, 2);
  f.time(5000);
  await f.oauth.poll(false);
  assert.equal(f.calls.length, 2);
  await f.oauth.poll(true);
  assert.equal(f.calls.length, 3);
  f.time(5000);
  await f.oauth.poll(true);
  assert.equal(f.calls.length, 3);
  f.time(5000);
  f.handler(async () =>
    json({ error: "rate_limited" }, 429, { "Retry-After": "30" }),
  );
  await f.oauth.poll(true);
  f.time(29000);
  await f.oauth.poll(true);
  assert.equal(f.calls.length, 4);
  f.time(1000);
  await f.oauth.poll(true);
  assert.equal(f.calls.length, 5);
  assert.equal(f.stored(), null);
});
test("poll expiry and cancellation discard memory-only transaction", async () => {
  const f = fixture();
  await f.oauth.begin("p1");
  f.time(600000);
  await assert.rejects(f.oauth.poll(true), /expired_token/);
  assert.equal(await f.oauth.poll(true), undefined);
  await f.oauth.begin("p1");
  f.oauth.cancel();
  f.time(5000);
  assert.equal(await f.oauth.poll(true), undefined);
  assert.equal(f.stored(), null);
});
test("uncertain token delivery stops polling instead of replaying the device code", async () => {
  for (const unavailable of [false, true]) {
    const f = fixture();
    await f.oauth.begin("p1");
    f.time(5000);
    let exchanges = 0;
    f.handler(async () => {
      exchanges++;
      if (unavailable) return json({ error: "temporarily_unavailable" }, 503);
      throw new Error("connection lost after upstream consumed the code");
    });
    await assert.rejects(f.oauth.poll(true), /DEVICE_EXCHANGE_UNCERTAIN/);
    f.time(60000);
    assert.equal(await f.oauth.poll(true), undefined);
    assert.equal(exchanges, 1);
    assert.equal(f.stored(), null);
  }
});
test("post-redemption status errors cannot restart device polling", async () => {
  for (const error of [
    "temporarily_unavailable",
    "rate_limited",
    "authorization_pending",
  ]) {
    const f = fixture();
    await f.oauth.begin("p1");
    f.time(5000);
    let exchanges = 0;
    f.handler(async (url) => {
      if (url.includes("/status")) return json({ error }, 503);
      exchanges++;
      return json(token);
    });
    await assert.rejects(f.oauth.poll(true), new RegExp(error));
    f.time(60000);
    assert.equal(await f.oauth.poll(true), undefined);
    assert.equal(exchanges, 1);
    assert.equal(f.stored(), null);
  }
});
test("single in-flight poll and cancellation reject late redemption", async () => {
  const f = fixture();
  await f.oauth.begin("p1");
  f.time(5000);
  let release!: (r: Response) => void;
  f.handler(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const first = f.oauth.poll(true);
  await f.oauth.poll(true);
  assert.equal(f.calls.length, 3);
  f.oauth.cancel();
  release(json(token));
  await assert.rejects(first, /CANCELLED/);
  assert.equal(f.stored(), null);
});
test("refresh serializes and persists replacement before use", async () => {
  const f = fixture();
  await f.login();
  const original = f.calls.filter((c) => c.url.endsWith("/oauth/token")).length;
  const a = f.oauth.refresh("p1"),
    b = f.oauth.refresh("p1");
  assert.equal(a, b);
  await a;
  assert.equal(
    f.calls.filter((c) => c.url.endsWith("/oauth/token")).length,
    original + 1,
  );
  assert.equal(
    JSON.parse(f.stored()!).grants.p1.access_token,
    token.access_token,
  );
});
test("uncertain refresh clears grant and never retries spent refresh token", async () => {
  const f = fixture();
  await f.login();
  f.handler(async (url) => {
    if (url.includes("/status")) return json({ enabled: true });
    throw Error("timeout");
  });
  await assert.rejects(f.oauth.refresh("p1"), /NETWORK_UNCERTAIN/);
  assert.equal(await f.oauth.grant("p1"), undefined);
  await assert.rejects(f.oauth.refresh("p1"), /LOGIN_REQUIRED/);
});
test("secure persistence failure never releases credentials", async () => {
  const f = fixture();
  f.failWrite();
  await assert.rejects(f.login(), /SECURE_STORAGE_UNAVAILABLE/);
  assert.equal(f.stored(), null);
  await assert.rejects(f.oauth.grant("p1"), /SECURE_STORAGE_UNAVAILABLE/);
});
test("logout epoch prevents late refresh restoration", async () => {
  const f = fixture();
  await f.login();
  let release!: (r: Response) => void;
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  f.handler(async (url) => {
    if (url.includes("/status"))
      return json({
        enabled: true,
        connected: true,
        subject: "user-a",
        projectId: "p1",
        expiresAt: 2000000,
      });
    if (url.endsWith("/revoke")) return new Response(null, { status: 200 });
    requested();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const refreshing = f.oauth.refresh("p1");
  await started;
  assert.equal(await f.oauth.logout(), true);
  release(json(token));
  await assert.rejects(refreshing, /CANCELLED/);
  assert.equal(f.stored(), null);
  assert.equal(await f.oauth.grant("p1"), undefined);
});
test("identity from introspection cannot mix accounts across projects", async () => {
  const f = fixture();
  await f.login("p1");
  f.handler(async (url) =>
    url.includes("/status")
      ? json({
          enabled: true,
          connected: true,
          subject: "other-user",
          projectId: "p2",
          expiresAt: 2000000,
        })
      : url.includes("device_authorization")
        ? json(device)
        : json(token),
  );
  await assert.rejects(f.login("p2"), /DISCONNECT_OTHER_ACCOUNT_FIRST/);
  assert.equal(await f.oauth.grant("p2"), undefined);
  assert.equal((await f.oauth.grant("p1"))?.subject, "user-a");
});
test("room snapshots isolate account/project, require explicit offline and expire", () => {
  const cache = new RoomAccessCache<string[]>();
  cache.set("a", "p1", ["room"], 200, 100);
  assert.equal(cache.offline("b", "p1", 101, true), undefined);
  assert.equal(cache.offline("a", "p2", 101, true), undefined);
  assert.equal(cache.offline("a", "p1", 101, false), undefined);
  assert.deepEqual(cache.offline("a", "p1", 101, true)?.value, ["room"]);
  assert.equal(cache.offline("a", "p1", 200, true), undefined);
});
test("denial clears project across identities; logout clears all projects", () => {
  const cache = new RoomAccessCache<string[]>();
  cache.set("a", "p1", ["one"], 200, 100);
  cache.set("b", "p1", ["two"], 200, 100);
  cache.set("a", "p2", ["three"], 200, 100);
  cache.clear("p1");
  assert.equal(cache.offline("a", "p1", 101, true), undefined);
  assert.equal(cache.offline("b", "p1", 101, true), undefined);
  assert.ok(cache.offline("a", "p2", 101, true));
  cache.clear();
  assert.equal(cache.offline("a", "p2", 101, true), undefined);
});
test("refresh tombstones persisted grant before exchange (crash requires login)", async () => {
  const f = fixture();
  await f.login();
  let release!: (r: Response) => void;
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  f.handler(async (url) => {
    if (url.includes("/status"))
      return json({
        enabled: true,
        connected: true,
        subject: "user-a",
        projectId: "p1",
        expiresAt: 2000000,
      });
    assert.equal(JSON.parse(f.stored()!).grants.p1, undefined);
    requested();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const refreshing = f.oauth.refresh("p1");
  await started;
  assert.equal(await f.oauth.grant("p1"), undefined);
  f.oauth.cancel();
  release(json(token));
  await assert.rejects(refreshing, /CANCELLED/);
  assert.equal(JSON.parse(f.stored()!).grants.p1, undefined);
});
test("failed secure tombstone never sends refresh request", async () => {
  const f = fixture();
  await f.login();
  f.failWrite();
  const before = f.calls.filter((c) => c.url.endsWith("/oauth/token")).length;
  await assert.rejects(f.oauth.refresh("p1"), /SECURE_STORAGE_UNAVAILABLE/);
  assert.equal(
    f.calls.filter((c) => c.url.endsWith("/oauth/token")).length,
    before,
  );
});
test("forget project invalidates in-flight refresh without restoring a denied grant", async () => {
  const f = fixture();
  await f.login();
  let release!: (r: Response) => void;
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  f.handler(async (url) => {
    if (url.includes("/status")) return json({ enabled: true });
    requested();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const refreshing = f.oauth.refresh("p1");
  await started;
  await f.oauth.forget("p1");
  release(json(token));
  await assert.rejects(refreshing, /CANCELLED/);
  assert.equal(await f.oauth.grant("p1"), undefined);
});
test("project generations preserve unrelated requests and reject stale status after logout", () => {
  const generations = new AccessGeneration();
  const p1 = generations.capture("p1"),
    p2 = generations.capture("p2");
  // Cache-only renewal deliberately does not revoke the acquisition generation.
  assert.ok(generations.matches("p1", p1));
  generations.clear("p1");
  assert.equal(generations.matches("p1", p1), false);
  assert.ok(generations.matches("p2", p2));
  generations.clear();
  assert.equal(generations.matches("p2", p2), false);
});
test("nonsecret web logout tombstone survives reload and is observed by another tab", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const first = new WebLogoutBarrier(storage),
    second = new WebLogoutBarrier(storage);
  assert.equal(first.isBlocked(), false);
  first.logout();
  assert.equal(second.isBlocked(), true);
  const reload = new WebLogoutBarrier(storage);
  assert.equal(reload.isBlocked(), true);
  assert.deepEqual([...values.keys()], [WEB_LOGOUT_KEY]);
  assert.match(values.get(WEB_LOGOUT_KEY)!, /^\d+\.\d/);
  reload.explicitConnect();
  assert.equal(reload.isBlocked(), false);
});
test("unavailable web storage fails closed", () => {
  const barrier = new WebLogoutBarrier({
    getItem: () => {
      throw Error();
    },
    setItem: () => {
      throw Error();
    },
    removeItem: () => {
      throw Error();
    },
  });
  assert.equal(barrier.isBlocked(), true);
  assert.throws(() => barrier.logout());
  assert.throws(() => barrier.explicitConnect());
});
test("service credential denial clears rooms but is not a user grant denial", () => {
  assert.equal(isUserGrantDenial(401, "INVALID_INTEGRATION_CREDENTIAL"), false);
  assert.equal(isUserGrantDenial(401, "invalid_token"), true);
  assert.equal(isUserGrantDenial(403, "PROJECT_FORBIDDEN"), true);
});
test("callback banner consumes only fixed outcomes and strips credentials", () => {
  assert.deepEqual(
    consumeAuthOutcome(
      "https://ouvro.test/?archidocAuth=denied&code=private&state=private&x=1",
    ),
    { outcome: "denied", cleanUrl: "/?x=1" },
  );
  assert.equal(
    consumeAuthOutcome("https://ouvro.test/?archidocAuth=arbitrary").outcome,
    undefined,
  );
  assert.equal(
    consumeAuthOutcome(
      "https://ouvro.test/?archidocAuth=connected&archidocAuth=denied",
    ).outcome,
    undefined,
  );
});
function webFixture() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const barrier = new WebLogoutBarrier(storage);
  barrier.logout();
  let generation = 0,
    sessionGrants = ["old-project"],
    starts = 0,
    statuses = 0;
  const d = {
    barrier,
    generation: () => String(generation),
    status: async () => ({ enabled: true, csrfToken: `csrf-${++statuses}` }),
    resetSession: async (_csrf: string) => {
      sessionGrants = [];
      return true;
    },
    start: async (csrf: string) => {
      assert.equal(csrf, "csrf-2");
      starts++;
      return "https://archiouvro.com/oauth/authorize";
    },
  };
  return {
    d,
    storage,
    barrier,
    starts: () => starts,
    grants: () => sessionGrants,
    logout: () => {
      generation++;
      barrier.logout();
    },
  };
}
test("web session reset failure prevents start and keeps durable barrier", async () => {
  const f = webFixture();
  f.d.resetSession = async () => false;
  await assert.rejects(prepareWebConnection(f.d), /SESSION_RESET_FAILED/);
  assert.equal(f.starts(), 0);
  assert.equal(new WebLogoutBarrier(f.storage).isBlocked(), true);
  assert.deepEqual(f.grants(), ["old-project"]);
});
test("web reconnect resets session before start; denied/abandoned reload cannot restore old grants", async () => {
  const f = webFixture();
  await prepareWebConnection(f.d);
  assert.equal(f.starts(), 1);
  assert.deepEqual(f.grants(), []);
  assert.equal(new WebLogoutBarrier(f.storage).isBlocked(), false);
  // Neither denial nor an abandoned browser transaction adds a grant. A query
  // outcome is display-only; the next status still has an empty server session.
  assert.equal(
    consumeAuthOutcome("https://ouvro.test/?archidocAuth=connected").outcome,
    "connected",
  );
  assert.deepEqual(f.grants(), []);
});
test("logout while web start is in flight cannot clear newer logout barrier", async () => {
  const f = webFixture();
  let release!: (url: string) => void, started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  f.d.start = async () => {
    started();
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const connecting = prepareWebConnection(f.d);
  await ready;
  f.logout();
  release("https://archiouvro.com/oauth/authorize");
  await assert.rejects(connecting, /CANCELLED/);
  assert.equal(new WebLogoutBarrier(f.storage).isBlocked(), true);
});
test("cross-tab logout revision cancels late start even before storage event dispatch", async () => {
  const f = webFixture();
  let release!: (url: string) => void, started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  f.d.start = async () => {
    started();
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const connecting = prepareWebConnection(f.d);
  await ready;
  new WebLogoutBarrier(f.storage).logout();
  release("https://archiouvro.com/oauth/authorize");
  await assert.rejects(connecting, /CANCELLED/);
  assert.equal(f.barrier.isBlocked(), true);
});
test("cancel during secure write durably compensates before fresh client reload", async () => {
  let now = 1000000,
    stored: string | null = null,
    deferred = false;
  let release!: () => void, writing!: () => void;
  const ready = new Promise<void>((resolve) => {
    writing = resolve;
  });
  const dependencies = {
    fetch: (async (input: any) => {
      const url = String(input);
      return url.endsWith("/.well-known/oauth-authorization-server")
        ? json(metadata("https://archiouvro.com"))
        : url.includes("/status")
          ? json({
              enabled: true,
              connected: true,
              subject: "user-a",
              projectId: new URL(url).searchParams.get("projectId"),
              expiresAt: 2000000,
            })
          : url.includes("device_authorization")
            ? json(device)
            : json(token);
    }) as typeof fetch,
    base: () => "https://ouvro.test",
    now: () => now,
    read: async () => stored,
    write: async (value: string) => {
      if (deferred) {
        deferred = false;
        writing();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      stored = value;
    },
    clear: async () => {
      stored = null;
    },
    invalidate: () => {},
  };
  const oauth = new NativeOAuth(dependencies);
  await oauth.begin("unrelated");
  now += 5000;
  await oauth.poll(true);
  await oauth.begin("cancelled");
  now += 5000;
  deferred = true;
  const accepting = oauth.poll(true);
  await ready;
  oauth.cancel();
  release();
  await assert.rejects(accepting, /CANCELLED/);
  const reloaded = new NativeOAuth(dependencies);
  assert.equal(await reloaded.grant("cancelled"), undefined);
  assert.equal((await reloaded.grant("unrelated"))?.subject, "user-a");
});
