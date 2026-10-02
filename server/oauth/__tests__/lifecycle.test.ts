import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import { randomBytes } from "node:crypto";
import express, {
  type Request,
  type Response as ExpressResponse,
  type ErrorRequestHandler,
} from "express";
import {
  CallbackLifecycle,
  callbackDiagnostics,
  callbackLifecycle,
  isTimeout,
  type LifecycleDiagnostic,
  type LifecycleLogger,
} from "../lifecycle";
import { createOAuthRouter } from "../router";
import {
  Protocol,
  ORIGIN,
  AUDIENCE,
  SCOPE,
  type Config,
  type Transport,
} from "../protocol";
import { readPilotPolicy } from "../pilot-policy";
import { type Session, type SessionStore } from "../store";
import { discoveryPaths } from "../../../shared/archidoc-oauth-profile";

const secret = "SENTINEL-client-secret";
const integration = "SENTINEL-integration-credential";
const subject = "SENTINEL-user";
const project = "SENTINEL-project";
const state = "SENTINELstate".padEnd(43, "s");
const verifier = "SENTINELverifier".padEnd(43, "v");
const code = "SENTINEL-authorization-code";
const rawError = "SENTINEL-raw-error-stack";
const config: Config = {
  secret,
  integrationKey: integration,
  key: Buffer.alloc(32, 7),
  databaseUrl: "unused",
  profile: "production",
  pilot: readPilotPolicy({
    ARCHIDOC_OAUTH_PILOT_ENABLED: "true",
    ARCHIDOC_OAUTH_PILOT_SUBJECT: subject,
    ARCHIDOC_OAUTH_PILOT_PROJECT_ID: project,
  }),
};
const tokens = {
  access_token: "SENTINEL-access-token",
  refresh_token: "SENTINEL-refresh-token",
  token_type: "Bearer",
  expires_in: 600,
  scope: SCOPE,
};
const metadata = {
  issuer: "https://archiouvro.com",
  ...Object.fromEntries(
    Object.entries(discoveryPaths).map(([key, path]) => [
      key,
      "https://archiouvro.com" + path,
    ]),
  ),
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const validIdentity = () => ({
  active: true,
  sub: subject,
  client_id: "ouvro-web",
  aud: AUDIENCE,
  scope: SCOPE,
  exp: Math.floor(Date.now() / 1000) + 600,
  iat: Math.floor(Date.now() / 1000),
  project_ids: [project],
});
type Options = {
  token?: Transport;
  discovery?: Transport;
  identity?: Transport;
  logger?: LifecycleLogger;
  early?: boolean;
  disabled?: boolean;
  fault?: "lock" | "load" | "consume" | "persist";
};

async function fixture(options: Options = {}) {
  const entries: LifecycleDiagnostic[] = [];
  const calls: string[] = [];
  const trace: string[] = [];
  const rows = new Map<string, Session>();
  const queues = new Map<string, Promise<void>>();
  const saves = new Map<string, number>();
  const logger: LifecycleLogger = (entry) => {
    entries.push(entry);
    return options.logger?.(entry);
  };
  const store: SessionStore = {
    async lock(id, fn) {
      trace.push("lock");
      if (options.fault === "lock") throw new Error(rawError);
      const previous = queues.get(id) || Promise.resolve();
      let release!: () => void;
      const next = new Promise<void>((resolve) => {
        release = resolve;
      });
      queues.set(
        id,
        previous.then(() => next),
      );
      await previous;
      try {
        return await fn({
          load: async () => {
            trace.push("load");
            if (options.fault === "load") throw new Error(rawError);
            return structuredClone(rows.get(id));
          },
          save: async (session) => {
            const count = (saves.get(id) || 0) + 1;
            saves.set(id, count);
            trace.push(count === 1 ? "consume" : "persist");
            if (
              (options.fault === "consume" && count === 1) ||
              (options.fault === "persist" && count === 2)
            )
              throw new Error(rawError);
            rows.set(id, structuredClone(session));
          },
          remove: async () => {
            rows.delete(id);
          },
          rotate: async (nextId, session) => {
            rows.delete(id);
            rows.set(nextId, structuredClone(session));
          },
        });
      } finally {
        release();
      }
    },
  };
  const app = express();
  if (options.early !== false) app.use(callbackDiagnostics(logger));
  app.use(express.json({ limit: "4kb" }));
  app.use(
    "/api",
    createOAuthRouter({
      config: () => (options.disabled ? undefined : config),
      store,
      lifecycleLogger: logger,
      transport: async (url, init) => {
        calls.push(url);
        if (url.endsWith("/.well-known/oauth-authorization-server")) {
          trace.push("discovery");
          return options.discovery
            ? options.discovery(url, init)
            : json(metadata);
        }
        if (url.endsWith("/oauth/token")) {
          trace.push("transport");
          assert.equal(
            entries.filter(
              (entry) => entry.event === "token_request_dispatched",
            ).length,
            calls.filter((value) => value.endsWith("/oauth/token")).length,
            "dispatch must precede actual transport",
          );
          return options.token ? options.token(url, init) : json(tokens);
        }
        if (url.endsWith("/oauth/introspect"))
          return options.identity
            ? options.identity(url, init)
            : json(validIdentity());
        if (url.endsWith("/oauth/revoke")) return json({});
        throw new Error("Unmocked transport: no external requests permitted");
      },
    }),
  );
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    res
      .status(error.status === 413 ? 413 : 400)
      .json({ error: "invalid_request" });
  };
  app.use(errors);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const request = (
    path: string,
    cookie?: string,
    body?: string,
    headers: Record<string, string> = {},
  ) =>
    new Promise<{
      status: number;
      headers: import("node:http").IncomingHttpHeaders;
      body: string;
    }>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: "127.0.0.1",
          port,
          path,
          method: "GET",
          headers: {
            ...(cookie ? { Cookie: cookie } : {}),
            ...(body === undefined
              ? {}
              : {
                  "Content-Type": "application/json",
                  "Content-Length": Buffer.byteLength(body),
                }),
            ...headers,
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            text += chunk;
          });
          res.on("end", () =>
            resolve({
              status: res.statusCode!,
              headers: res.headers,
              body: text,
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  const seed = () => {
    const id = randomBytes(32).toString("base64url"),
      credential = randomBytes(32).toString("base64url");
    const session: Session = {
      profile: "production",
      policyFingerprint: config.pilot!.enabled
        ? config.pilot!.fingerprint
        : undefined,
      credential,
      csrf: "SENTINEL-csrf",
      expires: Date.now() + 600000,
      grants: {},
      pending: { state, verifier, project, expires: Date.now() + 600000 },
    };
    rows.set(id, session);
    return { id, session, cookie: `__Host-ouvro=${id}.${credential}` };
  };
  return {
    entries,
    calls,
    trace,
    rows,
    seed,
    request,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
const path = `/api/auth/archidoc/callback?state=${state}&code=${code}`;
function terminal(entries: LifecycleDiagnostic[]) {
  const outcomes = entries.filter(
    (entry) => entry.event === "callback_outcome",
  );
  assert.equal(outcomes.length, 1);
  assert.equal(
    entries.filter((entry) => entry.event === "callback_received").length,
    1,
  );
  assert.equal(new Set(entries.map((entry) => entry.requestId)).size, 1);
  for (const entry of entries) {
    assert.equal(entry.diagnosticVersion, "oauth-lifecycle-v1");
    assert.match(
      entry.requestId,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.equal(new Date(entry.timestamp).toISOString(), entry.timestamp);
  }
  return outcomes[0];
}

for (const scenario of [
  "no-cookie",
  "missing-session",
  "credential-mismatch",
  "profile-mismatch",
  "pending-missing",
  "expired",
  "mismatch",
  "duplicate",
  "issuer",
  "denial",
  "provider-error",
  "disabled",
  "policy",
  "project",
  "lock",
  "load",
  "consume",
] as const) {
  test(`callback entry and no exchange: ${scenario}`, async () => {
    const f = await fixture({
      disabled: scenario === "disabled",
      fault: ["lock", "load", "consume"].includes(scenario)
        ? (scenario as Options["fault"])
        : undefined,
    });
    try {
      const seed = f.seed();
      let callbackPath = path;
      if (scenario === "missing-session") f.rows.clear();
      if (scenario === "credential-mismatch")
        seed.session.credential = "x".repeat(43);
      if (scenario === "profile-mismatch") seed.session.profile = "development";
      if (scenario === "pending-missing") delete seed.session.pending;
      if (scenario === "expired") seed.session.pending!.expires = 1;
      if (scenario === "mismatch") seed.session.pending!.state = "x".repeat(43);
      if (scenario === "duplicate") callbackPath += "&code=duplicate";
      if (scenario === "issuer") callbackPath += "&iss=SENTINEL-issuer";
      if (scenario === "denial")
        callbackPath = path.replace(`code=${code}`, "error=access_denied");
      if (scenario === "provider-error")
        callbackPath = path.replace(
          `code=${code}`,
          "error=temporarily_unavailable",
        );
      if (scenario === "policy") seed.session.policyFingerprint = "obsolete";
      if (scenario === "project") seed.session.pending!.project = "not-allowed";
      const response = await f.request(
        callbackPath,
        scenario === "no-cookie" ? undefined : seed.cookie,
      );
      const result = terminal(f.entries);
      const categories = {
        "no-cookie": "session_unavailable",
        "missing-session": "session_unavailable",
        "credential-mismatch": "session_unavailable",
        "profile-mismatch": "session_unavailable",
        "pending-missing": "pending_state_unavailable",
        expired: "state_expired",
        mismatch: "state_rejected",
        duplicate: "request_rejected",
        issuer: "request_rejected",
        denial: "authorization_denied",
        "provider-error": "authorization_error",
        disabled: "auth_unavailable",
        policy: "policy_rejected",
        project: "policy_rejected",
        lock: "session_unavailable",
        load: "session_unavailable",
        consume: "state_persistence_failure",
      };
      assert.equal(result.category, categories[scenario]);
      assert.equal(result.tokenRequestAttempted, false);
      assert.equal(result.httpStatus, response.status);
      assert.equal(result.responseCompletion, "finished");
      assert.equal(f.entries.length, 2);
      assert.deepEqual(f.calls, []);
      if (["expired", "mismatch", "duplicate", "issuer"].includes(scenario))
        assert.ok(
          f.rows.get(seed.id)?.pending,
          "invalid binding must not consume state",
        );
      if (["denial", "provider-error", "project"].includes(scenario))
        assert.equal(f.rows.get(seed.id)?.pending, undefined);
    } finally {
      await f.close();
    }
  });
}

for (const scenario of [
  "http",
  "http-invalid-json",
  "http-oversize",
  "network",
  "timeout",
  "nested-timeout",
  "invalid-json",
  "invalid-schema",
  "oversize",
  "read-network",
  "read-timeout",
  "persist",
  "identity",
  "success",
] as const) {
  test(`dispatch/outcome and preserved callback behavior: ${scenario}`, async () => {
    const f = await fixture({
      fault: scenario === "persist" ? "persist" : undefined,
      identity:
        scenario === "identity"
          ? async () => json({ active: false })
          : undefined,
      token: async (_url, init) => {
        assert.equal(
          new URLSearchParams(String(init.body)).get("code_verifier"),
          verifier,
        );
        assert.equal(init.redirect, "error");
        if (scenario === "http")
          return json(
            { error: "invalid_grant", error_description: rawError },
            400,
          );
        if (scenario === "http-invalid-json")
          return new Response(rawError, { status: 502 });
        if (scenario === "http-oversize")
          return new Response("x".repeat(2_000_001), { status: 502 });
        if (scenario === "network") throw new Error(rawError);
        if (scenario === "timeout")
          throw new DOMException(rawError, "TimeoutError");
        if (scenario === "nested-timeout")
          throw Object.assign(new Error(rawError), {
            cause: { code: "UND_ERR_CONNECT_TIMEOUT" },
          });
        if (scenario === "invalid-json") return new Response(rawError);
        if (scenario === "invalid-schema")
          return json({ ...tokens, expires_in: -1 });
        if (scenario === "oversize") return new Response("x".repeat(2_000_001));
        if (scenario === "read-network" || scenario === "read-timeout")
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(
                  scenario === "read-timeout"
                    ? new DOMException(rawError, "TimeoutError")
                    : new Error(rawError),
                );
              },
            }),
          );
        return json(tokens);
      },
    });
    try {
      const seed = f.seed();
      const response = await f.request(path, seed.cookie);
      const result = terminal(f.entries);
      const categories = {
        http: "token_http_rejection",
        "http-invalid-json": "token_http_rejection",
        "http-oversize": "token_http_rejection",
        network: "token_network_failure",
        timeout: "token_timeout",
        "nested-timeout": "token_timeout",
        "invalid-json": "token_response_invalid",
        "invalid-schema": "token_response_invalid",
        oversize: "token_response_invalid",
        "read-network": "token_network_failure",
        "read-timeout": "token_timeout",
        persist: "token_persistence_failure",
        identity: "identity_validation_failure",
        success: "none",
      };
      assert.equal(result.category, categories[scenario]);
      assert.equal(
        result.outcome,
        scenario === "success" ? "success" : "failure",
      );
      assert.equal(result.tokenRequestAttempted, true);
      assert.equal(
        result.httpStatus,
        303,
        "upstream status is not the callback redirect status",
      );
      assert.equal(
        result.tokenHttpStatus,
        scenario === "http"
          ? 400
          : scenario.startsWith("http-")
            ? 502
            : ["network", "timeout", "nested-timeout"].includes(scenario)
              ? undefined
              : 200,
      );
      assert.deepEqual(
        f.entries.map((entry) => entry.event),
        ["callback_received", "token_request_dispatched", "callback_outcome"],
      );
      assert.equal(
        f.calls.filter((url) => url.endsWith("/oauth/token")).length,
        1,
        "no retries",
      );
      assert.equal(f.rows.get(seed.id)?.pending, undefined);
      assert.equal(
        response.headers.location,
        `${ORIGIN}/archidoc-pilot?archidocAuth=${scenario === "success" ? "connected" : "failed"}`,
      );
      assert.deepEqual(f.trace.slice(0, 5), [
        "lock",
        "load",
        "consume",
        "discovery",
        "transport",
      ]);
      if (scenario === "success") {
        assert.ok(response.headers["set-cookie"]);
        assert.equal(
          f.rows.get(seed.id)?.grants[project].access,
          tokens.access_token,
        );
        assert.equal(result.stage, "success");
      } else assert.deepEqual(f.rows.get(seed.id)?.grants, {});
    } finally {
      await f.close();
    }
  });
}

test("discovery failure never claims token dispatch, and consumes state in existing order", async () => {
  const f = await fixture({
    discovery: async () => {
      throw new Error(rawError);
    },
  });
  try {
    const seed = f.seed();
    await f.request(path, seed.cookie);
    assert.equal(terminal(f.entries).category, "discovery_failure");
    assert.equal(f.entries.length, 2);
    assert.equal(f.rows.get(seed.id)?.pending, undefined);
    assert.equal(f.calls.length, 1);
  } finally {
    await f.close();
  }
});

const invalidVerifiers = [
  { label: "missing", value: undefined, unavailable: true },
  { label: "null", value: null, unavailable: true },
  { label: "empty", value: "", unavailable: true },
  { label: "false", value: false, unavailable: false },
  { label: "zero", value: 0, unavailable: false },
  { label: "number", value: 42, unavailable: false },
  { label: "array", value: ["SENTINEL-array-verifier"], unavailable: false },
  {
    label: "object",
    value: { secret: "SENTINEL-object-verifier" },
    unavailable: false,
  },
];
for (const sample of invalidVerifiers)
  for (const logging of ["normal", "throw", "reject"] as const) {
    test(`PKCE ${sample.label}, logger ${logging}: block before discovery, consume once, safe failure`, async () => {
      const f = await fixture({
        logger: () => {
          if (logging === "throw") throw new Error(rawError);
          if (logging === "reject") return Promise.reject(new Error(rawError));
        },
      });
      try {
        const seed = f.seed();
        if (sample.label === "missing")
          delete (
            seed.session.pending as Partial<NonNullable<Session["pending"]>>
          ).verifier;
        else
          (seed.session.pending as { verifier: unknown }).verifier =
            sample.value;
        const response = await f.request(path, seed.cookie);
        assert.equal(response.status, 303);
        assert.equal(
          response.headers.location,
          `${ORIGIN}/archidoc-pilot?archidocAuth=failed`,
        );
        assert.equal(response.headers["set-cookie"], undefined);
        const result = terminal(f.entries);
        assert.equal(result.stage, "token_preparation");
        assert.equal(
          result.category,
          sample.unavailable
            ? "pkce_verifier_unavailable"
            : "pkce_verifier_invalid",
        );
        assert.equal(result.pkceVerifierUnavailable, sample.unavailable);
        assert.equal(result.outcome, "failure");
        assert.equal(result.httpStatus, 303);
        assert.equal(result.responseCompletion, "finished");
        assert.equal(result.tokenRequestAttempted, false);
        assert.equal(result.tokenHttpStatus, undefined);
        assert.deepEqual(
          f.entries.map((entry) => entry.event),
          ["callback_received", "callback_outcome"],
        );
        assert.deepEqual(
          f.calls,
          [],
          "neither discovery nor token transport may run",
        );
        assert.deepEqual(f.trace, ["lock", "load", "consume"]);
        assert.equal(f.rows.get(seed.id)?.pending, undefined);
        assert.deepEqual(f.rows.get(seed.id)?.grants, {});

        const firstCount = f.entries.length;
        const repeated = await f.request(path, seed.cookie);
        assert.equal(repeated.status, 400);
        assert.equal(
          terminal(f.entries.slice(firstCount)).category,
          "pending_state_unavailable",
        );
        assert.deepEqual(f.calls, []);
        assert.deepEqual(f.trace, ["lock", "load", "consume", "lock", "load"]);
        assert.equal(
          f.rows.get(seed.id)?.pending,
          undefined,
          "never restore state to make the code retryable",
        );
        assert.equal(
          new Set(f.entries.map((entry) => entry.requestId)).size,
          2,
        );
        const logged = JSON.stringify(f.entries);
        for (const sensitive of [
          "SENTINEL",
          seed.id,
          seed.cookie,
          seed.session.credential,
        ]) {
          assert.equal(logged.includes(sensitive), false);
          assert.equal(response.body.includes(sensitive), false);
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
      } finally {
        await f.close();
      }
    });
  }

for (const sample of invalidVerifiers) {
  test(`shared Protocol.tokens boundary blocks ${sample.label} even without diagnostics`, async () => {
    let calls = 0;
    const protocol = new Protocol(config, async () => {
      calls++;
      throw new Error("Transport must not be invoked");
    });
    await assert.rejects(
      protocol.tokens({
        grant_type: "authorization_code",
        code,
        code_verifier: sample.value,
      } as unknown as Record<string, string>),
      {
        status: 400,
        code: sample.unavailable
          ? "PKCE_VERIFIER_UNAVAILABLE"
          : "PKCE_VERIFIER_INVALID",
      },
    );
    assert.equal(calls, 0);
  });
}

for (const storedVerifier of [
  verifier,
  " \tSENTINEL-unchanged-verifier+%&\n ",
  " ",
]) {
  test(`non-empty stored verifier passes unchanged (${storedVerifier === verifier ? "canonical" : storedVerifier === " " ? "whitespace" : "untrimmed"})`, async () => {
    const f = await fixture({
      token: async (_url, init) => {
        assert.equal(
          new URLSearchParams(String(init.body)).get("code_verifier"),
          storedVerifier,
        );
        return json(tokens);
      },
    });
    try {
      const seed = f.seed();
      seed.session.pending!.verifier = storedVerifier;
      const response = await f.request(path, seed.cookie);
      assert.equal(
        response.headers.location,
        `${ORIGIN}/archidoc-pilot?archidocAuth=connected`,
      );
      assert.ok(response.headers["set-cookie"]);
      const result = terminal(f.entries);
      assert.equal(result.outcome, "success");
      assert.equal(result.pkceVerifierUnavailable, false);
      assert.equal(result.tokenRequestAttempted, true);
      assert.equal(f.rows.get(seed.id)?.pending, undefined);
      assert.equal(
        f.rows.get(seed.id)?.grants[project].access,
        tokens.access_token,
      );
      assert.deepEqual(f.trace, [
        "lock",
        "load",
        "consume",
        "discovery",
        "transport",
        "persist",
      ]);
    } finally {
      await f.close();
    }
  });
}

test("refresh token calls do not require or validate a PKCE verifier", async () => {
  const requests: URLSearchParams[] = [];
  const protocol = new Protocol(config, async (url, init) => {
    if (url.endsWith("/.well-known/oauth-authorization-server"))
      return json(metadata);
    assert.ok(url.endsWith("/oauth/token"));
    requests.push(new URLSearchParams(String(init.body)));
    return json(tokens);
  });
  for (const sample of invalidVerifiers) {
    const result = await protocol.tokens({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      code_verifier: sample.value,
    } as unknown as Record<string, string>);
    assert.deepEqual(result, tokens);
  }
  assert.equal(requests.length, invalidVerifiers.length);
  assert.ok(
    requests.every(
      (form) =>
        form.get("grant_type") === "refresh_token" &&
        form.get("refresh_token") === tokens.refresh_token,
    ),
  );
});

test("invalid stored verifier is not coerced or substituted at the shared boundary", async () => {
  let calls = 0;
  const protocol = new Protocol(config, async () => {
    calls++;
    throw new Error("Transport must not be invoked");
  });
  const malformed = {
    toString() {
      throw new Error("SENTINEL-coercion-must-not-run");
    },
  };
  await assert.rejects(
    protocol.tokens({
      grant_type: "authorization_code",
      code,
      code_verifier: malformed,
    } as unknown as Record<string, string>),
    { status: 400, code: "PKCE_VERIFIER_INVALID" },
  );
  assert.equal(calls, 0);
});

for (const scenario of [
  "expiry",
  "state-rejection",
  "denial",
  "consumption-failure",
] as const) {
  test(`existing ${scenario} precedes missing-verifier guard`, async () => {
    const f = await fixture({
      fault: scenario === "consumption-failure" ? "consume" : undefined,
    });
    try {
      const seed = f.seed();
      delete (seed.session.pending as Partial<NonNullable<Session["pending"]>>)
        .verifier;
      if (scenario === "expiry") seed.session.pending!.expires = 1;
      if (scenario === "state-rejection")
        seed.session.pending!.state = "x".repeat(43);
      await f.request(
        scenario === "denial"
          ? path.replace(`code=${code}`, "error=access_denied")
          : path,
        seed.cookie,
      );
      const result = terminal(f.entries);
      assert.equal(
        result.category,
        {
          expiry: "state_expired",
          "state-rejection": "state_rejected",
          denial: "authorization_denied",
          "consumption-failure": "state_persistence_failure",
        }[scenario],
      );
      assert.equal(
        result.pkceVerifierUnavailable,
        false,
        "absence was not examined before earlier checks",
      );
      assert.equal(result.tokenRequestAttempted, false);
      assert.equal(
        f.rows.get(seed.id)?.pending === undefined,
        scenario === "denial",
      );
      assert.deepEqual(f.calls, []);
    } finally {
      await f.close();
    }
  });
}

for (const [body, status] of [
  ["{SENTINEL-parser-body", 400],
  [JSON.stringify({ data: "SENTINEL".repeat(1000) }), 413],
] as const) {
  test(`early diagnostics precede JSON parser rejection ${status}`, async () => {
    const f = await fixture();
    try {
      const response = await f.request(path, undefined, body);
      const result = terminal(f.entries);
      assert.equal(response.status, status);
      assert.equal(result.httpStatus, status);
      assert.equal(result.stage, "callback_entry");
      assert.equal(result.category, "request_rejected");
      assert.deepEqual(f.trace, []);
      assert.deepEqual(f.calls, []);
      assert.equal(JSON.stringify(f.entries).includes("SENTINEL"), false);
    } finally {
      await f.close();
    }
  });
}

test("router-only mounting still produces one callback lifecycle", async () => {
  const f = await fixture({ early: false });
  try {
    await f.request(path);
    assert.equal(terminal(f.entries).category, "session_unavailable");
  } finally {
    await f.close();
  }
});

test("concurrent callbacks have independent IDs, stages and outcomes", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let arrived!: () => void;
  const started = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const f = await fixture({
    token: async () => {
      arrived();
      await gate;
      return json(tokens);
    },
  });
  try {
    const first = f.seed(),
      second = f.seed();
    second.session.pending!.expires = 1;
    const success = f.request(path, first.cookie);
    await started;
    await f.request(path, second.cookie);
    release();
    await success;
    const groups = new Map<string, LifecycleDiagnostic[]>();
    for (const entry of f.entries)
      groups.set(entry.requestId, [
        ...(groups.get(entry.requestId) || []),
        entry,
      ]);
    assert.equal(groups.size, 2);
    const results = [...groups.values()].map(terminal);
    assert.deepEqual(results.map((result) => result.category).sort(), [
      "none",
      "state_expired",
    ]);
    assert.equal(
      results.find((result) => result.category === "state_expired")!
        .tokenRequestAttempted,
      false,
    );
  } finally {
    release();
    await f.close();
  }
});

test("concurrent replay in one session never claims prior consumption as proven", async () => {
  const f = await fixture({
    token: async () => json({ error: "invalid_grant" }, 400),
  });
  try {
    const seed = f.seed();
    await Promise.all([
      f.request(path, seed.cookie),
      f.request(path, seed.cookie),
    ]);
    assert.equal(
      f.calls.filter((url) => url.endsWith("/oauth/token")).length,
      1,
    );
    assert.deepEqual(
      f.entries
        .filter((entry) => entry.event === "callback_outcome")
        .map((entry) => entry.category)
        .sort(),
      ["pending_state_unavailable", "token_http_rejection"],
    );
    assert.equal(new Set(f.entries.map((entry) => entry.requestId)).size, 2);
  } finally {
    await f.close();
  }
});

test("finish/close dedup, premature status omission and late processing snapshots", () => {
  for (const sequence of [
    "finish-close",
    "close-finish",
    "closed-after-headers",
    "late-dispatch",
  ] as const) {
    const entries: LifecycleDiagnostic[] = [];
    const req = {} as Request;
    const res = Object.assign(new EventEmitter(), {
      statusCode: 303,
      headersSent: sequence === "closed-after-headers",
      writableFinished: false,
    }) as unknown as ExpressResponse;
    const diagnostic = callbackLifecycle(req, res, (entry) => {
      entries.push(entry);
    });
    assert.equal(callbackLifecycle(req, res), diagnostic);
    diagnostic.at("state_consumption");
    if (sequence === "finish-close") {
      diagnostic.at("success");
      diagnostic.result("none", "success");
      res.emit("finish");
      res.emit("close");
    } else {
      res.emit("close");
      if (sequence === "late-dispatch") {
        diagnostic.at("token_preparation");
        diagnostic.dispatched();
        diagnostic.dispatched();
      }
      diagnostic.at("success");
      diagnostic.result("none", "success");
      res.emit("finish");
    }
    const result = terminal(entries);
    assert.equal(
      result.responseCompletion,
      sequence === "finish-close" ? "finished" : "premature_close",
    );
    assert.equal(
      result.httpStatus,
      ["finish-close", "closed-after-headers"].includes(sequence)
        ? 303
        : undefined,
    );
    assert.equal(
      result.outcome,
      sequence === "finish-close" ? "success" : "interrupted",
    );
    if (sequence === "late-dispatch") {
      assert.equal(result.stage, "state_consumption");
      assert.equal(result.tokenRequestAttempted, false);
      assert.equal(entries[2].event, "token_request_dispatched");
      assert.equal(entries[2].tokenRequestAttempted, true);
    }
  }
});

test("sensitive sentinels cannot enter lifecycle schema via queries, credentials, errors or upstream bodies", async () => {
  const f = await fixture({
    token: async () =>
      json(
        {
          error: "SENTINEL-upstream-error",
          error_description: rawError,
          ...tokens,
        },
        401,
      ),
  });
  try {
    const seed = f.seed();
    await f.request(path, seed.cookie, undefined, {
      "X-Request-ID": "SENTINEL-request-id",
    });
    const result = terminal(f.entries);
    assert.equal(result.category, "token_http_rejection");
    const serialized = JSON.stringify(f.entries);
    for (const value of [
      "SENTINEL",
      seed.id,
      seed.session.credential,
      Buffer.from(`ouvro-web:${secret}`).toString("base64"),
      seed.cookie,
    ]) {
      assert.equal(serialized.includes(value), false);
    }
    const fields = new Set([
      "diagnosticVersion",
      "timestamp",
      "requestId",
      "event",
      "stage",
      "tokenRequestAttempted",
      "pkceVerifierUnavailable",
      "outcome",
      "category",
      "httpStatus",
      "tokenHttpStatus",
      "responseCompletion",
    ]);
    for (const entry of f.entries) {
      assert.ok(Object.keys(entry).every((key) => fields.has(key)));
      assert.ok(JSON.stringify(entry).length < 700);
    }
  } finally {
    await f.close();
  }
});

for (const loggerFailure of ["throw", "reject"] as const)
  for (const flow of ["success", "rejection"] as const) {
    test(`${loggerFailure} logger cannot alter ${flow} OAuth behavior`, async () => {
      const f = await fixture({
        logger: () => {
          if (loggerFailure === "throw") throw new Error(rawError);
          return Promise.reject(new Error(rawError));
        },
        token: async () =>
          flow === "success"
            ? json(tokens)
            : json({ error: "invalid_grant" }, 400),
      });
      try {
        const seed = f.seed();
        const response = await f.request(path, seed.cookie);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(response.status, 303);
        assert.equal(
          terminal(f.entries).outcome,
          flow === "success" ? "success" : "failure",
        );
        assert.equal(f.rows.get(seed.id)?.pending, undefined);
        assert.equal(
          Boolean(f.rows.get(seed.id)?.grants[project]),
          flow === "success",
        );
      } finally {
        await f.close();
      }
    });
  }

test("existing discovery logger rejected promises remain fail-safe", async () => {
  const protocol = new Protocol(
    config,
    async () => {
      throw new Error(rawError);
    },
    () => Promise.reject(new Error("SENTINEL-logger")),
  );
  await assert.rejects(
    protocol.tokens({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
    }),
    { code: "OAUTH_DISCOVERY_INVALID" },
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("default console sinks are also fail-safe for returned rejected promises", async () => {
  const originalInfo = console.info,
    originalWarn = console.warn;
  try {
    console.info = () => Promise.reject(new Error(rawError));
    console.warn = () => Promise.reject(new Error(rawError));
    const diagnostic = new CallbackLifecycle();
    diagnostic.complete({ statusCode: 400, headersSent: true }, true);
    const protocol = new Protocol(config, async () => {
      throw new Error(rawError);
    });
    await assert.rejects(
      protocol.tokens({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
      }),
      { code: "OAUTH_DISCOVERY_INVALID" },
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
  } finally {
    console.info = originalInfo;
    console.warn = originalWarn;
  }
});

test("a never-settling logger is not awaited by callback processing", async () => {
  const f = await fixture({ logger: () => new Promise<void>(() => {}) });
  try {
    const seed = f.seed();
    const response = await f.request(path, seed.cookie);
    assert.equal(response.status, 303);
    assert.equal(terminal(f.entries).outcome, "success");
  } finally {
    await f.close();
  }
});

test("timeout detection and numeric status fields are bounded and never stringify hostile errors", () => {
  assert.equal(
    isTimeout({ code: rawError, name: rawError, message: "TimeoutError" }),
    false,
  );
  assert.equal(isTimeout(new DOMException(rawError, "AbortError")), false);
  assert.equal(
    isTimeout({
      get name() {
        throw new Error(rawError);
      },
    }),
    false,
  );
  const controller = new AbortController();
  controller.abort(new DOMException(rawError, "TimeoutError"));
  assert.equal(isTimeout(new Error(rawError), controller.signal), true);
  const entries: LifecycleDiagnostic[] = [];
  const diagnostic = new CallbackLifecycle((entry) => {
    entries.push(entry);
  });
  diagnostic.tokenResponse(999999, false);
  diagnostic.complete({ statusCode: NaN, headersSent: true }, true);
  assert.equal(terminal(entries).tokenHttpStatus, undefined);
  assert.equal(terminal(entries).httpStatus, undefined);
});
