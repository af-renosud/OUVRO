import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const lib = (name: string) =>
  pathToFileURL(path.resolve(__dirname, "..", name)).href;
type Company = { id: string; name: string };
let stored: unknown[] = [];
let fetchList: () => Promise<Company[]>;
let reconnect: (() => void) | undefined;

mock.module("@react-native-community/netinfo", {
  defaultExport: {
    addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
      reconnect = () => listener({ isConnected: true });
      return () => {
        reconnect = undefined;
      };
    },
  },
});
mock.module(lib("archidoc-api.ts"), {
  namedExports: { fetchContractors: () => fetchList() },
});
mock.module(lib("durable-queue-store.ts"), {
  namedExports: {
    DurableQueueStore: class {
      listeners = new Set<() => void>();
      async load() {
        return stored;
      }
      async save(entries: unknown[]) {
        stored = entries;
      }
      subscribe(fn: () => void) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      }
      emit() {
        this.listeners.forEach((fn) => fn());
      }
    },
  },
});

test("contractor refresh shares the active request, not stale cached names", async () => {
  const { OfflineContractorsService } = await import("../offline-contractors");
  stored = [
    {
      localId: "contractors",
      contractors: [{ id: "old", name: "Old" }],
      cachedAt: "old",
    },
  ];
  let complete!: (companies: Company[]) => void;
  let calls = 0;
  fetchList = () => {
    calls++;
    return new Promise((resolve) => {
      complete = resolve;
    });
  };
  const service = new OfflineContractorsService();
  await service.initialize();
  let updates = 0;
  service.subscribe(() => updates++);
  reconnect!();
  let settled = false;
  const pending = service.getContractorsOfflineFirst().then((result) => {
    settled = true;
    return result;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  assert.equal(calls, 1);
  const fresh = [{ id: "real", name: "Real company" }];
  complete(fresh);
  assert.deepEqual((await pending).contractors, fresh);
  assert.equal(updates, 1);
  fetchList = async () => {
    throw new Error("offline");
  };
  const offline = await service.getContractorsOfflineFirst();
  assert.equal(offline.fromCache, true);
  assert.deepEqual(offline.contractors, fresh);
  service.destroy();
});

test("legacy samples are discarded and never offered offline", async () => {
  const { OfflineContractorsService } = await import("../offline-contractors");
  stored = [
    {
      localId: "contractors",
      contractors: [{ id: "ent-1", name: "Sample" }],
      cachedAt: "old",
    },
  ];
  fetchList = async () => {
    throw new Error("offline");
  };
  const service = new OfflineContractorsService();
  await assert.rejects(service.getContractorsOfflineFirst(), /offline/);
  assert.deepEqual(stored, []);
  assert.equal(service.getCached(), null);
  fetchList = async () => [{ id: "ent-2", name: "Sample" }];
  await assert.rejects(service.getContractorsOfflineFirst(), /sample data/);
  fetchList = async () => [];
  const empty = await service.getContractorsOfflineFirst();
  assert.deepEqual(empty.contractors, []);
  assert.equal(empty.fromCache, false);
  service.destroy();
});
