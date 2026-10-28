import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
import type { MappedProject } from "../archidoc-types";
import { savedDQERoute, visibleDQEProject } from "../dqe-offline-navigation";

const disk = new Map<string, string>();
let failSave = false;
mock.module(
  pathToFileURL(path.resolve(__dirname, "../durable-queue-store.ts")).href,
  {
    namedExports: {
      DurableQueueStore: class {
        static async keys(prefix: string) {
          return [...disk.keys()].filter((key) => key.startsWith(prefix));
        }
        constructor(private key: string) {}
        async load() {
          return JSON.parse(disk.get(this.key) ?? "[]");
        }
        async save(entries: unknown[]) {
          if (failSave) throw new Error("disk full");
          disk.set(this.key, JSON.stringify(entries));
        }
      },
    },
  },
);
const project = (id: string, items: unknown[] = []): MappedProject =>
  ({ id, name: id, items, lotContractors: { A: "company" } }) as MappedProject;

test("DQE survives cold restart; failed refresh preserves data and timestamps; projects stay isolated", async () => {
  const { ProjectDQECache } = await import("../project-dqe-cache");
  const first = new ProjectDQECache();
  const a = project("a", [{ id: "article-a" }]);
  const saved = await first.refresh("a", async () => a);
  await first.refresh("b", async () => project("b", [{ id: "article-b" }]));
  const restarted = new ProjectDQECache();
  assert.deepEqual((await restarted.read("a"))?.project, a);
  await assert.rejects(
    restarted.refresh("a", async () => {
      throw new Error("no signal");
    }),
  );
  assert.equal((await restarted.read("a"))?.cachedAt, saved.cachedAt);
  assert.equal((await restarted.read("a"))?.fromCache, true);
  assert.equal((await restarted.read("b"))?.project?.items[0].id, "article-b");
  assert.equal(await restarted.read("unseen"), undefined);
  const savedProjects = await restarted.listSaved();
  assert.deepEqual(savedProjects.map((entry) => entry.project?.id).sort(), [
    "a",
    "b",
  ]);
  // The native project list can navigate directly without either online query.
  assert.deepEqual(
    savedDQERoute(savedProjects.find((entry) => entry.project?.id === "a")!),
    {
      projectId: "a",
      projectName: "a",
    },
  );
  await restarted.refresh("a", async () => project("a"));
  assert.deepEqual((await new ProjectDQECache().read("a"))?.project?.items, []);
  await restarted.refresh("a", async () => null);
  assert.equal((await restarted.read("a"))?.project, null);
});

test("refresh recovers, coalesces requests, rejects cross-project data and reports persistence failure", async () => {
  const { ProjectDQECache } = await import("../project-dqe-cache");
  const cache = new ProjectDQECache();
  let resolve!: (value: MappedProject) => void;
  const pending = cache.refresh(
    "c",
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  assert.equal(
    cache.refresh("c", async () => project("wrong")),
    pending,
  );
  resolve(project("c"));
  assert.equal((await pending).persisted, true);
  await assert.rejects(cache.refresh("c", async () => project("wrong")));
  assert.equal((await cache.read("c"))?.project?.id, "c");
  failSave = true;
  const fresh = await cache.refresh("c", async () =>
    project("c", [{ id: "new" }]),
  );
  assert.equal(fresh.persisted, false);
  assert.equal(fresh.fromCache, false);
  failSave = false;
  const recovered = await cache.refresh("c", async () => fresh.project);
  assert.equal(recovered.persisted, true);
  assert.equal((await cache.read("c"))?.project?.items[0].id, "new");
});

test("denied access removes the saved snapshot", async () => {
  const { ProjectDQECache } = await import("../project-dqe-cache");
  const cache = new ProjectDQECache();
  await cache.refresh("private", async () => project("private"));
  const retained = await cache.read("private");
  await assert.rejects(
    cache.refresh("private", async () => {
      throw Object.assign(new Error("denied"), { status: 403 });
    }),
  );
  assert.equal(await cache.read("private"), undefined);
  await assert.rejects(
    cache.refresh("private", async () => {
      throw new Error("offline retry");
    }),
  );
  assert.equal(cache.isDenied("private"), true);
  assert.equal(
    visibleDQEProject(retained, cache.isDenied("private"), true, false),
    undefined,
  );
  assert.equal(visibleDQEProject(retained, false, false, false), undefined);
  assert.equal(visibleDQEProject(retained, false, false, true)?.id, "private");
  assert.equal(await cache.read("private"), undefined);
  assert.equal(
    (await cache.listSaved()).some((entry) => entry.project?.id === "private"),
    false,
  );
  await cache.refresh("private", async () => project("private"));
  assert.equal(cache.isDenied("private"), false);
  assert.equal(
    visibleDQEProject(
      await cache.read("private"),
      cache.isDenied("private"),
      true,
      false,
    )?.id,
    "private",
  );
});
