import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createDevCaptureRouter, DevCaptureStore } from "../dev-capture";
import { type Config, type Transport, SCOPE, AUDIENCE } from "../protocol";
import {
  ARCHIDOC_DEV_ORIGIN,
  discoveryPaths,
  OUVRO_DEV_INTEGRATION_PROJECT,
} from "../../../shared/archidoc-oauth-profile";

const config: Config = {
  secret: "oauth-secret",
  key: randomBytes(32),
  integrationKey: "test-integration-key",
  databaseUrl: "unused",
  profile: "development",
};
const project = OUVRO_DEV_INTEGRATION_PROJECT;
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
async function fixture(
  options: {
    env?: string;
    subject?: string;
    project?: string;
    rooms?: string[];
    missingKey?: boolean;
    upstream?: (payload: any, call: number) => Promise<Response>;
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "ouvro-dev-harness-"));
  const calls: { url: string; init: RequestInit; payload: any }[] = [];
  const transport: Transport = async (url, init) => {
    if (url.endsWith("/.well-known/oauth-authorization-server"))
      return json({
        issuer: "https://archiouvro.com",
        ...Object.fromEntries(
          Object.entries(discoveryPaths).map(([key, value]) => [
            key,
            ARCHIDOC_DEV_ORIGIN + value,
          ]),
        ),
      });
    if (url.endsWith("/oauth/introspect"))
      return json({
        active: true,
        sub: options.subject || "ouvro-dev-integration-user",
        client_id: "ouvro-expo-go",
        aud: AUDIENCE,
        scope: SCOPE,
        exp: Math.floor(Date.now() / 1000) + 600,
        iat: Math.floor(Date.now() / 1000),
        project_ids: [options.project || project],
      });
    if (url.endsWith("/rooms"))
      return json({
        projectId: project,
        rooms: (
          options.rooms || ["RDC.01.Test room", "ETG.02.Test office"]
        ).map((reference) => ({
          reference,
          name: "test",
          floor: "test",
          roomNumber: "test",
        })),
      });
    assert.equal(url, `${ARCHIDOC_DEV_ORIGIN}/api/ouvro/snags`);
    assert.equal(
      (init.headers as Record<string, string>).Authorization,
      "Bearer test-integration-key",
    );
    const payload = JSON.parse(init.body as string);
    calls.push({ url, init, payload });
    return options.upstream
      ? options.upstream(payload, calls.length)
      : json(
          {
            archidocSnagId: `id-${payload.type}`,
            ...(calls.length > 2 ? { duplicate: true } : {}),
          },
          calls.length > 2 ? 200 : 201,
        );
  };
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createDevCaptureRouter({
      config: () => ({
        ...config,
        integrationKey: options.missingKey ? "" : config.integrationKey,
      }),
      environment: () =>
        ({
          NODE_ENV: options.env || "development",
          ARCHIDOC_OAUTH_DEV_ENABLED: "true",
        }) as NodeJS.ProcessEnv,
      transport,
      store: new DevCaptureStore(join(dir, "state")),
    }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/api/dev-captures`;
  const request = (path = "", auth = true) =>
    fetch(base + path, {
      method: path ? "POST" : "GET",
      headers: {
        ...(auth ? { Authorization: "Bearer synthetic-token" } : {}),
        ...(path ? { "Content-Type": "application/json" } : {}),
      },
      ...(path ? { body: "{}" } : {}),
    });
  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  };
  return { request, close, calls, dir };
}
test("authentication, profile, operator, and exact room gates deny any writes", async () => {
  for (const options of [
    { env: "production" },
    { missingKey: true },
    { project: "other" },
    { subject: "other" },
    { rooms: ["RDC.01.Test room"] },
    {},
  ]) {
    const f = await fixture(options);
    try {
      const response = await f.request(
        "/reserve/submit",
        Object.keys(options).length !== 0,
      );
      assert.notEqual(response.status, 200);
      assert.equal(f.calls.length, 0);
    } finally {
      await f.close();
    }
  }
});
test("two pinned payloads persist before sends; replay is bounded and preserves IDs", async () => {
  const f = await fixture();
  try {
    const first = await f.request("/reserve/submit");
    assert.equal(first.status, 200);
    const reserve = (await first.json()).captures[0];
    assert.equal(reserve.httpStatus, 201);
    const saved = JSON.parse(
      await readFile(join(f.dir, "state", "state.json"), "utf8"),
    );
    assert.equal(saved.reserve.payload.localId, reserve.localId);
    assert.notEqual(
      saved.reserve.payload.localId,
      saved.defaut.payload.localId,
    );
    assert.equal(saved.defaut.phase, "pending");
    assert.equal(
      saved.reserve.destination,
      `${ARCHIDOC_DEV_ORIGIN}/api/ouvro/snags`,
    );
    assert.equal(f.calls[0].payload.location, "RDC.01.Test room");
    assert.equal(f.calls[0].payload.type, "reserve");
    const second = await f.request("/defaut/submit");
    assert.equal(second.status, 200);
    assert.equal(f.calls[1].payload.location, "ETG.02.Test office");
    assert.equal(f.calls[1].payload.type, "defaut");
    for (const kind of ["reserve", "defaut"]) {
      const replay = await f.request(`/${kind}/replay`);
      assert.equal(
        (await replay.json()).captures.find((c: any) => c.type === kind).replay,
        "verified",
      );
      assert.equal((await f.request(`/${kind}/replay`)).status, 409);
      assert.deepEqual(
        f.calls.find((c) => c.payload.type === kind)!.payload,
        f.calls.findLast((c) => c.payload.type === kind)!.payload,
      );
    }
    assert.equal(f.calls.length, 4);
  } finally {
    await f.close();
  }
});
test("timeout keeps original ID across explicit retry and restart; 201 after uncertain is valid", async () => {
  const f = await fixture({
    upstream: async (payload, call) => {
      if (call === 1) throw Error("timeout");
      return json({ archidocSnagId: `id-${payload.type}` }, 201);
    },
  });
  try {
    const initial = (await (await f.request("/reserve/submit")).json())
      .captures[0];
    assert.equal(initial.phase, "uncertain");
    assert.equal(initial.httpStatus, null);
    const persisted = await new DevCaptureStore(join(f.dir, "state")).load();
    assert.equal(persisted?.reserve.payload.localId, initial.localId);
    assert.equal(persisted?.reserve.phase, "uncertain");
    const retry = (await (await f.request("/reserve/retry")).json())
      .captures[0];
    assert.equal(retry.phase, "success");
    assert.equal(retry.localId, initial.localId);
    assert.deepEqual(f.calls[0].payload, f.calls[1].payload);
    assert.equal((await f.request("/reserve/retry")).status, 409);
  } finally {
    await f.close();
  }
});
test("partially initialized state fails closed instead of minting new IDs", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.dir, "state"));
    assert.equal((await f.request("/reserve/submit")).status, 503);
    assert.equal(f.calls.length, 0);
  } finally {
    await f.close();
  }
});
test("corrupt persisted state fails closed", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.dir, "state"));
    await writeFile(join(f.dir, "state", "state.json"), "{broken");
    assert.equal((await f.request("/reserve/submit")).status, 503);
    assert.equal(f.calls.length, 0);
  } finally {
    await f.close();
  }
});
test("invalid upstream ID and feature-disabled response never count as success", async () => {
  const f = await fixture({
    upstream: async (_payload, call) =>
      call === 1
        ? json({ archidocSnagId: "" }, 201)
        : json({ error: "FEATURE_DISABLED" }, 503),
  });
  try {
    const reserve = (await (await f.request("/reserve/submit")).json())
      .captures[0];
    assert.equal(reserve.phase, "uncertain");
    assert.equal(reserve.archidocSnagId, null);
    const defaut = (await (await f.request("/defaut/submit")).json())
      .captures[1];
    assert.equal(defaut.httpStatus, 503);
    assert.equal(defaut.error, "FEATURE_DISABLED");
    assert.equal(defaut.phase, "failed");
  } finally {
    await f.close();
  }
});
test("malformed JSON is uncertain; duplicate replay with different ID never verifies", async () => {
  const f = await fixture({
    upstream: async (payload, call) =>
      call === 1
        ? new Response("<html>proxy</html>", {
            status: 201,
            headers: { "Content-Type": "text/html" },
          })
        : call === 2
          ? json({ archidocSnagId: "id-1", duplicate: true })
          : json({ archidocSnagId: "different-id", duplicate: true }),
  });
  try {
    const initial = (await (await f.request("/reserve/submit")).json())
      .captures[0];
    assert.equal(initial.phase, "uncertain");
    assert.equal(initial.error, "INVALID_UPSTREAM_JSON");
    const retry = (await (await f.request("/reserve/retry")).json())
      .captures[0];
    assert.equal(retry.archidocSnagId, "id-1");
    const replay = (await (await f.request("/reserve/replay")).json())
      .captures[0];
    assert.equal(replay.replay, "uncertain");
    assert.equal(replay.archidocSnagId, "id-1");
    assert.equal((await f.request("/reserve/replay")).status, 409);
  } finally {
    await f.close();
  }
});
