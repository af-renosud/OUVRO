import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request } from "express";
import { readFileSync } from "node:fs";
import {
  createSignoffAuthorizer,
  createAuthorityCodec,
  AUTHORITY_LABEL,
  COMPANY_AUTHORITY_ID,
} from "../signoff-authority";

test("native company app requires no individual token, session or architect identity", async () => {
  const authorize = createSignoffAuthorizer({
    integrationAvailable: () => true,
  });
  for (const headers of [
    {},
    { authorization: "Bearer expired-user-token" },
    { cookie: "expired-session" },
  ]) {
    assert.deepEqual(await authorize({ headers } as Request, "p"), {
      projectId: "p",
      author: { id: COMPANY_AUTHORITY_ID, name: AUTHORITY_LABEL },
    });
  }
});
test("missing company integration key and invalid project still fail explicitly", async () => {
  await assert.rejects(
    createSignoffAuthorizer({ integrationAvailable: () => false })(
      {} as Request,
      "p",
    ),
    (e: any) => e.code === "INTEGRATION_KEY_MISSING",
  );
  await assert.rejects(
    createSignoffAuthorizer({ integrationAvailable: () => true })(
      {} as Request,
      "../other",
    ),
  );
});
test("frozen attribution survives company-authority migration without impersonating another author", () => {
  const codec = createAuthorityCodec(() => Buffer.alloc(32, 4));
  const previous = {
    projectId: "p",
    author: { id: "previous-connected-user", name: AUTHORITY_LABEL },
  };
  const current = {
    projectId: "p",
    author: { id: COMPANY_AUTHORITY_ID, name: AUTHORITY_LABEL },
  };
  const old = codec.freeze(previous, "request_123");
  assert.deepEqual(codec.read(old, current, "request_123"), previous.author);
  assert.deepEqual(
    codec.read(codec.freeze(current, "request_456"), current, "request_456"),
    current.author,
  );
  assert.throws(() =>
    codec.read(old, { ...current, projectId: "other" }, "request_123"),
  );
  assert.throws(() => codec.read(old, current, "request_789"));
  assert.throws(() => codec.read(`x${old}`, current, "request_123"));
});
test("client and server sign-off paths have no individual authentication dependencies", () => {
  const client = readFileSync("client/lib/signoff-api.ts", "utf8");
  const server = readFileSync("server/oauth/signoff-authority.ts", "utf8");
  assert.doesNotMatch(
    client,
    /authStatus|nativeRoomHeaders|connectedHeaders|authorized architect session/,
  );
  assert.doesNotMatch(
    server,
    /PostgresSessionStore|protocol\.identity|configuration\(\)|csrf\(/,
  );
  assert.doesNotMatch(client, /OUVRO_API_KEY|ARCHIDOC_OAUTH_ENCRYPTION_KEY/);
});
