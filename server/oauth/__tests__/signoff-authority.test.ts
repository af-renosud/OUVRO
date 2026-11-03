import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  createSignoffAuthorizer,
  createAuthorityCodec,
  AUTHORITY_LABEL,
} from "../signoff-authority";
import { AUDIENCE, SCOPE, ISSUER, type Config } from "../protocol";
import {
  oauthCallback,
  discoveryPaths,
} from "../../../shared/archidoc-oauth-profile";
import type { Session, SessionStore } from "../store";

const config: Config = {
  secret: "fixture",
  key: Buffer.alloc(32, 4),
  databaseUrl: "unused",
  integrationKey: "fixture-key",
  profile: "production",
  pilot: {
    enabled: true,
    subject: "user",
    projectId: "p",
    fingerprint: "fixture",
  },
};
function setup() {
  let claims = {
    active: true,
    sub: "user",
    client_id: "ouvro-expo-go",
    aud: AUDIENCE,
    scope: SCOPE,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 600,
    project_ids: ["p"],
  };
  const session: Session = {
    profile: "production",
    credential: "b".repeat(43),
    csrf: "fixture-csrf",
    expires: Date.now() + 600000,
    grants: {
      p: {
        access: "test-access",
        refresh: "test-refresh",
        subject: "user",
        expires: Date.now() + 600000,
        scope: SCOPE,
      },
    },
  };
  let calls = 0;
  const authorize = createSignoffAuthorizer({
    config: () => config,
    store: {
      lock: async (_id, work) =>
        work({
          load: async () => session,
          save: async () => {
            throw new Error("no session writes");
          },
          remove: async () => {},
          rotate: async () => {},
        }),
    } as SessionStore,
    transport: async (url) => {
      if (new URL(url).pathname.includes(".well-known"))
        return Response.json({
          issuer: ISSUER,
          ...Object.fromEntries(
            Object.entries(discoveryPaths).map(([key, value]) => [
              key,
              ISSUER + value,
            ]),
          ),
        });
      calls++;
      assert.equal(new URL(url).pathname, "/oauth/introspect");
      return Response.json(claims);
    },
  });
  const req = (headers: Record<string, string>) =>
    ({
      headers,
      rawHeaders: Object.entries(headers).flat(),
      header: (key: string) => headers[key.toLowerCase()],
    }) as express.Request;
  return {
    authorize,
    session,
    req,
    setClaims: (value: Partial<typeof claims>) => {
      claims = { ...claims, ...value };
    },
    calls: () => calls,
  };
}
test("existing connected user/project suffices without a personal name or new capture consent", async () => {
  const f = setup();
  assert.deepEqual(
    await f.authorize(f.req({ authorization: "Bearer fake" }), "p"),
    {
      projectId: "p",
      author: { id: "user", name: AUTHORITY_LABEL },
    },
  );
  assert.equal(f.calls(), 1);
});
test("missing, ambiguous, expired, wrong-project and wrong-scope credentials fail closed", async () => {
  const f = setup();
  await assert.rejects(f.authorize(f.req({}), "p"));
  await assert.rejects(
    f.authorize(
      f.req({
        authorization: "Bearer fake",
        cookie: `__Host-ouvro=${"a".repeat(43)}.${"b".repeat(43)}`,
      }),
      "p",
    ),
  );
  assert.equal(f.calls(), 0);
  for (const claims of [
    { active: false },
    { project_ids: ["other"] },
    { scope: "unrelated" },
    { exp: 1 },
    { sub: "other" },
  ]) {
    const g = setup();
    g.setClaims(claims);
    await assert.rejects(
      g.authorize(g.req({ authorization: "Bearer fake" }), "p"),
    );
  }
});
test("existing browser session requires CSRF, matching subject and an unexpired session", async () => {
  const f = setup();
  f.setClaims({ client_id: "ouvro-web" });
  const headers = {
    cookie: `__Host-ouvro=${"a".repeat(43)}.${"b".repeat(43)}`,
    origin: new URL(oauthCallback("production")).origin,
    "x-csrf-token": "fixture-csrf",
  };
  assert.equal(
    (await f.authorize(f.req(headers), "p")).author.name,
    AUTHORITY_LABEL,
  );
  await assert.rejects(
    f.authorize(f.req({ ...headers, origin: "https://evil.test" }), "p"),
  );
  await assert.rejects(
    f.authorize(f.req({ ...headers, "x-csrf-token": "" }), "p"),
  );
  f.session.grants.p.subject = "other";
  await assert.rejects(f.authorize(f.req(headers), "p"));
  f.session.expires = 1;
  await assert.rejects(f.authorize(f.req(headers), "p"));
});
test("signed attribution stays frozen across restarts/name changes; rejects account/key/project changes and tampering", () => {
  const codec = createAuthorityCodec(() => config.key);
  const identity = {
    projectId: "p",
    author: { id: "user", name: AUTHORITY_LABEL },
  };
  const token = codec.freeze(identity, "request_123");
  const restarted = createAuthorityCodec(() => config.key);
  assert.deepEqual(
    restarted.read(
      token,
      { ...identity, author: { id: "user", name: "Later name" } },
      "request_123",
    ),
    identity.author,
  );
  for (const [current, key] of [
    [{ ...identity, projectId: "other" }, "request_123"],
    [
      { ...identity, author: { id: "other", name: AUTHORITY_LABEL } },
      "request_123",
    ],
    [identity, "request_456"],
  ] as const)
    assert.throws(() => restarted.read(token, current, key));
  assert.throws(() => restarted.read(`x${token}`, identity, "request_123"));
});
