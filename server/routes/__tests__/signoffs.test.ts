import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import {
  createSignoffsRouter,
  SignoffError,
  fileSignatureMatches,
} from "../signoffs";
import {
  signoffFixture,
  payloadFixture,
} from "../../../shared/signoffs-fixtures";
import {
  createAuthorityCodec,
  createSignoffAuthorizer,
  COMPANY_AUTHORITY_ID,
  AUTHORITY_LABEL,
} from "../../oauth/signoff-authority";
const authority = createAuthorityCodec(() => Buffer.alloc(32, 7));
const frozenAuthority = authority.freeze(
  {
    projectId: "p",
    author: { id: "trusted-architect", name: "Trusted Architect" },
  },
  "request_123",
);

async function appTest(
  run: (
    base: string,
    calls: { url: string; init?: RequestInit }[],
  ) => Promise<void>,
  options: {
    authorize?: "deny" | "wrong" | "default";
    status?: number;
    upload?: boolean;
    disabled?: boolean;
  } = {},
) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createSignoffsRouter({
      authority,
      ...(options.authorize === "default"
        ? {
            authorize: createSignoffAuthorizer({
              integrationAvailable: () => true,
            }),
          }
        : {
            authorize: async (_req, projectId) => {
              if (options.authorize === "deny")
                throw new SignoffError(401, "SESSION_REQUIRED");
              return {
                projectId: options.authorize === "wrong" ? "wrong" : projectId,
                author: { id: "trusted-architect", name: "Trusted Architect" },
              };
            },
          }),
      enabled: () => !options.disabled,
      headers: () => ({ Authorization: "Bearer fake-integration" }),
      validateOrigin: (_req, res, next) => {
        res.locals.archidocApiUrl = "https://archidoc.test";
        next();
      },
      transport: (async (url, init) => {
        calls.push({ url: String(url), init });
        const status = options.status ?? 200;
        const data = String(url).endsWith("/recipients")
          ? {
              contractors: [
                {
                  id: "company",
                  name: "Contractor",
                  email: "company@example.test",
                  contacts: [
                    {
                      id: 3,
                      name: "Contact",
                      email: "contact@example.test",
                      is_primary: true,
                    },
                  ],
                },
              ],
            }
          : status >= 400
            ? {
                error:
                  status === 410 ? "SIGNOFF_DELETED" : "REQUEST_KEY_REUSED",
              }
            : options.upload
              ? {
                  attachment: {
                    type: "file",
                    name: "a.pdf",
                    url: "/objects/a",
                    objectPath: "p/a",
                    mimeType: "application/pdf",
                    size: 9,
                  },
                }
              : { signoff: signoffFixture(), replayed: true };
        return Response.json(data, {
          status: String(url).endsWith("/recipients") ? 200 : status,
        });
      }) as typeof fetch,
    }),
  );
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await run(
      `http://127.0.0.1:${(server.address() as { port: number }).port}/api/signoffs/p`,
      calls,
    );
  } finally {
    await new Promise<void>((r, reject) =>
      server.close((e) => (e ? reject(e) : r())),
    );
  }
}
const post = (url: string, payload: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(payload as object),
      authority: frozenAuthority,
    }),
  });
test("native company authority loads recipients and submits without a personal session", async () =>
  appTest(
    async (url, calls) => {
      const frozen = await fetch(`${url}/authority`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_key: "request_123" }),
      });
      assert.equal(frozen.status, 200);
      assert.equal(frozen.headers.get("cache-control"), "no-store");
      assert.equal(calls.length, 0);
      const snapshot = await frozen.json();
      assert.equal((await fetch(`${url}/recipients`)).status, 200);
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payloadFixture(),
          authority: snapshot.authority,
        }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(String(calls.at(-1)!.init?.body)).author, {
        id: COMPANY_AUTHORITY_ID,
        name: AUTHORITY_LABEL,
      });
      assert.deepEqual(calls.at(-1)!.init?.headers, {
        Authorization: "Bearer fake-integration",
        "Content-Type": "application/json",
      });
    },
    { authorize: "default" },
  ));
for (const authorize of ["deny", "wrong"] as const)
  test(`rejects ${authorize} user/project`, async () =>
    appTest(
      async (url, calls) => {
        assert.equal(
          (await fetch(`${url}/recipients`)).status,
          authorize === "deny" ? 401 : 403,
        );
        assert.equal(calls.length, 0);
      },
      { authorize },
    ));
test("feature disabled prevents all upstream activity", async () =>
  appTest(
    async (url, calls) => {
      assert.equal((await fetch(url)).status, 503);
      assert.equal(calls.length, 0);
    },
    { disabled: true },
  ));
test("trusted author injected, key-only upstream, no cookie forwarding", async () =>
  appTest(async (url, calls) => {
    assert.equal((await post(url, payloadFixture())).status, 200);
    const call = calls.at(-1)!;
    const body = JSON.parse(String(call.init?.body));
    assert.deepEqual(body.author, {
      id: "trusted-architect",
      name: "Trusted Architect",
    });
    assert.equal(
      call.url,
      "https://archidoc.test/api/ouvro/projects/p/signoffs/",
    );
    assert.deepEqual(call.init?.headers, {
      Authorization: "Bearer fake-integration",
      "Content-Type": "application/json",
    });
    assert.equal(call.init?.redirect, "error");
  }));
test("client author, arbitrary email and invalid limits cannot submit", async () =>
  appTest(async (url, calls) => {
    assert.equal(
      (
        await post(url, {
          ...payloadFixture(),
          author: { id: "spoof", name: "Spoof" },
        })
      ).status,
      400,
    );
    assert.equal(
      (await post(url, { ...payloadFixture(), title: "x".repeat(501) })).status,
      400,
    );
    assert.equal(
      (
        await post(url, {
          ...payloadFixture(),
          recipient_email: "other@example.test",
        })
      ).status,
      409,
    );
    assert.equal(calls.filter((c) => c.init?.method === "POST").length, 0);
  }));
test("explicit contact accepts only its own directory email", async () =>
  appTest(async (url) => {
    assert.equal(
      (await post(url, { ...payloadFixture(), contractor_contact_id: 3 }))
        .status,
      409,
    );
    assert.equal(
      (
        await post(url, {
          ...payloadFixture(),
          contractor_contact_id: 3,
          recipient_email: "contact@example.test",
        })
      ).status,
      200,
    );
  }));
for (const status of [201, 202, 400, 401, 404, 409, 410, 500, 503])
  test(`preserves upstream ${status}`, async () =>
    appTest(
      async (url) => {
        assert.equal((await post(url, payloadFixture())).status, status);
      },
      { status },
    ));
test("opaque request key lookup and detail use scoped upstream path", async () =>
  appTest(async (url, calls) => {
    assert.equal((await fetch(`${url}/submissions/request_123`)).status, 200);
    assert.equal(
      calls.at(-1)?.url,
      "https://archidoc.test/api/ouvro/projects/p/signoffs/submissions/request_123",
    );
    assert.equal((await fetch(`${url}/12`)).status, 200);
    assert.equal((await fetch(`${url}/not-an-id`)).status, 400);
  }));
test("attachment signature and multipart validation; safe upload forwarding", async () =>
  appTest(
    async (url, calls) => {
      const bad = new FormData();
      bad.append("file", new Blob(["<svg/>"], { type: "image/png" }), "a.png");
      assert.equal(
        (await fetch(`${url}/attachments`, { method: "POST", body: bad }))
          .status,
        400,
      );
      const good = new FormData();
      good.append(
        "file",
        new Blob(["%PDF-test"], { type: "application/pdf" }),
        "a.pdf",
      );
      assert.equal(
        (await fetch(`${url}/attachments`, { method: "POST", body: good }))
          .status,
        200,
      );
      assert.deepEqual(calls.at(-1)?.init?.headers, {
        Authorization: "Bearer fake-integration",
      });
      assert.equal(
        fileSignatureMatches(Buffer.from("<svg/>"), "image/svg+xml"),
        false,
      );
    },
    { upload: true },
  ));
