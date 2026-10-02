import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createPilotPageRouter } from "../pilot-page";

const html = readFileSync("server/templates/archidoc-pilot.html", "utf8");

test("pilot page is inspectable without a grant and is never cacheable", async () => {
  const app = express();
  app.use(createPilotPageRouter());
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as { port: number }).port}/archidoc-pilot`,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.match(
      response.headers.get("content-security-policy") || "",
      /default-src 'none'.*connect-src 'self'/,
    );
    assert.match(await response.text(), /disabled>Connect to ARCHIDOC/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.doesNotMatch(
    html,
    /<script\s+src=|<link\s+[^>]*href=|\/api\/projects(?:\W|$)|\/api\/ouvro\/projects/,
  );
  assert.match(html, /"\/api\/auth\/archidoc\/pilot"/);
  assert.match(html, /"\/api\/project-rooms\?projectId="/);
  assert.match(html, /body: "{}"/);
  assert.doesNotMatch(
    html,
    /localStorage\.setItem\([^,]+,\s*(?:csrf|projectId)/,
  );
});

type Reply = { status?: number; body: Record<string, unknown> };
function page(
  respond: (path: string, options: Record<string, unknown>) => Promise<Reply>,
  query = "",
) {
  const nodes = new Map<
    string,
    {
      disabled: boolean;
      hidden: boolean;
      textContent: string;
      children: { textContent: string }[];
      onclick?: () => void;
      replaceChildren: (...items: { textContent: string }[]) => void;
    }
  >();
  for (const id of [
    "connect",
    "refresh",
    "logout",
    "message",
    "auth-outcome",
    "rooms",
  ]) {
    const node = {
      disabled: id !== "refresh",
      hidden: id === "auth-outcome",
      textContent: "",
      children: [] as { textContent: string }[],
      replaceChildren(...items: { textContent: string }[]) {
        this.children = items;
      },
    };
    nodes.set(id, node);
  }
  const events: Record<string, (event: { key: string }) => void> = {};
  const redirects: string[] = [];
  const stored: string[] = [];
  const cleaned: string[] = [];
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  runInNewContext(script, {
    document: {
      getElementById: (id: string) => nodes.get(id),
      createElement: () => ({ textContent: "" }),
    },
    fetch: async (path: string, options: Record<string, unknown>) => {
      const reply = await respond(path, options);
      return {
        ok: (reply.status || 200) < 400,
        status: reply.status || 200,
        json: async () => reply.body,
      };
    },
    window: {
      location: { assign: (url: string) => redirects.push(url) },
      addEventListener: (
        name: string,
        cb: (event: { key: string }) => void,
      ) => {
        events[name] = cb;
      },
    },
    location: {
      href: "https://ouvro.example/archidoc-pilot" + query,
      pathname: "/archidoc-pilot",
    },
    history: {
      replaceState: (_state: unknown, _title: string, url: string) => {
        cleaned.push(url);
      },
    },
    localStorage: { setItem: (key: string) => stored.push(key) },
    URL,
    Set,
    Date,
    Error,
    encodeURIComponent,
  });
  return {
    nodes,
    events,
    redirects,
    stored,
    cleaned,
    click: (id: string) => nodes.get(id)?.onclick?.(),
  };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("plain and structured labels render with empty metadata and an empty-name reference fallback", async () => {
  const rooms = [
    { reference: "SALON", name: "SALON", floor: "", roomNumber: "" },
    {
      reference: "RDC.01.Bureau",
      name: "Bureau",
      floor: "RDC",
      roomNumber: "01",
    },
    { reference: "Cuisine", name: "", floor: "", roomNumber: "" },
  ];
  const calls: string[] = [];
  const p = page(async (path) => {
    calls.push(path);
    if (path === "/api/auth/archidoc/pilot") {
      return {
        body: {
          enabled: true,
          connected: true,
          projectId: "approved",
          csrfToken: "csrf",
        },
      };
    }
    assert.equal(path, "/api/project-rooms?projectId=approved");
    return { body: { projectId: "approved", rooms } };
  });
  await tick();
  await tick();
  const rendered = p.nodes.get("rooms")!.children;
  assert.equal(rendered.length, 3);
  rooms.forEach((room, i) => {
    assert.ok(rendered[i].textContent.includes(room.reference));
    if (room.name) assert.ok(rendered[i].textContent.includes(room.name));
  });
  assert.deepEqual(calls, [
    "/api/auth/archidoc/pilot",
    "/api/project-rooms?projectId=approved",
  ]);
  assert.ok(!p.nodes.get("message")!.textContent.includes("Request failed"));
});

for (const bootstrap of [
  "available",
  "disabled",
  "error",
  "existing-connection",
] as const) {
  test(`safe callback failure stays visible after ${bootstrap} bootstrap without restarting OAuth`, async () => {
    const calls: string[] = [];
    const p = page(async (path) => {
      calls.push(path);
      if (path.startsWith("/api/project-rooms"))
        return { body: { projectId: "approved", rooms: [] } };
      assert.equal(
        path,
        "/api/auth/archidoc/pilot",
        "no start, exchange, or retry during page bootstrap",
      );
      if (bootstrap === "error")
        return { status: 503, body: { error: "AUTH_NOT_AVAILABLE" } };
      return {
        body: {
          enabled: bootstrap !== "disabled",
          connected: bootstrap === "existing-connection",
          csrfToken: "csrf",
          ...(bootstrap === "existing-connection"
            ? { projectId: "approved" }
            : {}),
        },
      };
    }, "?archidocAuth=failed&code=SENTINEL-code&state=SENTINEL-state");
    const initial = p.nodes.get("auth-outcome")?.textContent;
    assert.match(
      initial || "",
      /sign-in could not be completed.*new connection attempt manually/,
    );
    await tick();
    assert.equal(p.nodes.get("auth-outcome")?.textContent, initial);
    assert.equal(p.nodes.get("auth-outcome")?.hidden, false);
    assert.deepEqual(p.cleaned, ["/archidoc-pilot"]);
    assert.deepEqual(p.redirects, []);
    assert.ok(calls.length >= 1);
    assert.equal(
      [...p.nodes.values()].some((node) =>
        node.textContent.includes("SENTINEL"),
      ),
      false,
    );
  });
}

test("failed callback only starts a fresh connection after an explicit Connect click", async () => {
  const calls: string[] = [];
  const p = page(async (path) => {
    calls.push(path);
    if (path === "/api/auth/archidoc/pilot")
      return {
        body: { enabled: true, connected: false, csrfToken: "fresh-csrf" },
      };
    assert.equal(path, "/api/auth/archidoc/start");
    return {
      body: {
        authorizationUrl:
          "https://archiouvro.com/oauth/authorize?state=new-synthetic-state",
      },
    };
  }, "?archidocAuth=failed");
  await tick();
  assert.deepEqual(calls, ["/api/auth/archidoc/pilot"]);
  assert.deepEqual(p.redirects, []);
  p.click("connect");
  await tick();
  assert.deepEqual(calls, [
    "/api/auth/archidoc/pilot",
    "/api/auth/archidoc/pilot",
    "/api/auth/archidoc/start",
  ]);
  assert.equal(p.redirects.length, 1);
});

test("disabled policy cannot start authorization; connected pilot reads only its server-returned project", async () => {
  const paths: string[] = [];
  const disabled = page(async (path) => {
    paths.push(path);
    return { body: { enabled: false, connected: false } };
  });
  await tick();
  assert.equal(disabled.nodes.get("connect")?.disabled, true);
  disabled.click("connect");
  assert.deepEqual(paths, ["/api/auth/archidoc/pilot"]);
  assert.match(disabled.nodes.get("message")?.textContent || "", /unavailable/);
  const development = page(async () => ({
    status: 404,
    body: { error: "PILOT_NOT_AVAILABLE" },
  }));
  await tick();
  assert.equal(development.nodes.get("connect")?.disabled, true);
  assert.match(
    development.nodes.get("message")?.textContent || "",
    /Production pilot unavailable/,
  );

  const calls: { path: string; options: Record<string, unknown> }[] = [];
  const connected = page(async (path, options) => {
    calls.push({ path, options });
    if (path === "/api/auth/archidoc/pilot")
      return {
        body: {
          enabled: true,
          connected: true,
          csrfToken: "csrf",
          projectId: "approved",
        },
      };
    return {
      body: {
        projectId: "approved",
        rooms: [{ name: "Lobby", reference: "L", floor: "1", roomNumber: "1" }],
      },
    };
  });
  await tick();
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/api/auth/archidoc/pilot", "/api/project-rooms?projectId=approved"],
  );
  assert.equal(connected.nodes.get("rooms")?.children.length, 1);
  assert.equal(connected.nodes.get("connect")?.disabled, true);
});

test("connect requires click and sends empty body with fresh CSRF; logout reports unconfirmed revocation and clears rooms", async () => {
  const calls: { path: string; options: Record<string, unknown> }[] = [];
  let count = 0;
  const p = page(async (path, options) => {
    calls.push({ path, options });
    if (path === "/api/auth/archidoc/pilot") {
      count++;
      return {
        body: {
          enabled: true,
          connected: count > 2,
          csrfToken: "csrf-" + count,
          ...(count > 2 ? { projectId: "approved" } : {}),
        },
      };
    }
    if (path === "/api/auth/archidoc/start")
      return {
        body: {
          authorizationUrl:
            "https://archiouvro.com/oauth/authorize?state=opaque",
        },
      };
    if (path === "/api/auth/archidoc/logout")
      return { body: { revocationConfirmed: false } };
    return { body: { projectId: "approved", rooms: [] } };
  });
  await tick();
  assert.equal(calls.length, 1);
  p.click("connect");
  await tick();
  assert.equal(calls[1].path, "/api/auth/archidoc/pilot");
  assert.equal(calls[2].path, "/api/auth/archidoc/start");
  assert.equal(calls[2].options.body, "{}");
  assert.equal(
    (calls[2].options.headers as Record<string, string>)["X-CSRF-Token"],
    "csrf-2",
  );
  assert.equal(p.redirects.length, 1);
  p.click("refresh");
  await tick();
  p.click("logout");
  await tick();
  assert.equal(calls.at(-1)?.path, "/api/auth/archidoc/logout");
  assert.equal(calls.at(-1)?.options.body, "{}");
  assert.match(
    p.nodes.get("message")?.textContent || "",
    /remote revocation was not confirmed/,
  );
  assert.equal(p.nodes.get("rooms")?.children.length, 0);
  assert.equal(p.nodes.get("connect")?.disabled, true);
  assert.deepEqual(p.stored, ["ouvro-archidoc-pilot-logout"]);
});

test("cross-tab logout discards late room reads and requires a fresh bootstrap", async () => {
  let release!: (reply: Reply) => void;
  const pending = new Promise<Reply>((resolve) => {
    release = resolve;
  });
  const p = page(async (path) =>
    path === "/api/auth/archidoc/pilot"
      ? {
          body: {
            enabled: true,
            connected: true,
            csrfToken: "csrf",
            projectId: "approved",
          },
        }
      : pending,
  );
  await tick();
  p.events.storage({ key: "ouvro-archidoc-pilot-logout" });
  release({
    body: {
      projectId: "approved",
      rooms: [{ name: "Stale", reference: "S", floor: "1", roomNumber: "1" }],
    },
  });
  await tick();
  assert.equal(p.nodes.get("rooms")?.children.length, 0);
  assert.equal(p.nodes.get("connect")?.disabled, true);
  assert.match(p.nodes.get("message")?.textContent || "", /another tab/);
});

test("disabled pilot retains owned CSRF for explicit cleanup without permitting Connect", async () => {
  const calls: { path: string; options: Record<string, unknown> }[] = [];
  const p = page(async (path, options) => {
    calls.push({ path, options });
    if (path === "/api/auth/archidoc/pilot")
      return {
        body: { enabled: false, connected: false, csrfToken: "owned-csrf" },
      };
    return { body: { revocationConfirmed: false } };
  });
  await tick();
  assert.equal(p.nodes.get("connect")?.disabled, true);
  assert.equal(p.nodes.get("logout")?.disabled, false);
  p.click("connect");
  assert.equal(calls.length, 1);
  p.click("logout");
  await tick();
  assert.equal(calls[1].path, "/api/auth/archidoc/logout");
  assert.equal(
    (calls[1].options.headers as Record<string, string>)["X-CSRF-Token"],
    "owned-csrf",
  );
  assert.equal(calls[1].options.body, "{}");
  assert.match(
    p.nodes.get("message")?.textContent || "",
    /remote revocation was not confirmed/,
  );
  assert.equal(p.nodes.get("logout")?.disabled, true);
});

test("failed room read clears rooms but retains explicit disconnect for owned session", async () => {
  let reads = 0;
  const calls: string[] = [];
  const p = page(async (path) => {
    calls.push(path);
    if (path === "/api/auth/archidoc/pilot")
      return {
        body: {
          enabled: true,
          connected: true,
          csrfToken: "owned-csrf",
          projectId: "approved",
        },
      };
    if (path === "/api/auth/archidoc/logout")
      return { body: { revocationConfirmed: true } };
    reads++;
    return reads === 1
      ? {
          body: {
            projectId: "approved",
            rooms: [
              { name: "Lobby", reference: "L", floor: "1", roomNumber: "1" },
            ],
          },
        }
      : { status: 503, body: { error: "ROOM_AUTH_UNAVAILABLE" } };
  });
  await tick();
  assert.equal(p.nodes.get("rooms")?.children.length, 1);
  p.click("refresh");
  await tick();
  assert.equal(p.nodes.get("rooms")?.children.length, 0);
  assert.equal(p.nodes.get("connect")?.disabled, true);
  assert.equal(p.nodes.get("logout")?.disabled, false);
  p.click("logout");
  await tick();
  assert.equal(calls.at(-1), "/api/auth/archidoc/logout");
  assert.equal(p.nodes.get("logout")?.disabled, true);
});
