/**
 * Fault-injection tests for the fire-and-forget voice command pipeline:
 * duplicate-record safety across storage failures and interruptions.
 *
 * Run with:
 *   node --experimental-test-module-mocks --import tsx --test client/lib/__tests__/offline-voice-commands.test.ts
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const lib = (f: string) => pathToFileURL(path.resolve(__dirname, "..", f)).href;
// These fault-injection cases exercise the legacy worker after authorization.
// Production pause behavior is tested separately in capture-dispatch-policy.
mock.module(lib("capture-dispatch-policy.ts"), {
  namedExports: { legacyCaptureDispatchAllowed: async () => true },
});

// React Native global used by the modules under test.
(globalThis as any).__DEV__ = false;

// ── In-memory AsyncStorage with failure injection ────────────────────────────
const storage = new Map<string, string>();
let failNextSetItem = false;
mock.module("@react-native-async-storage/async-storage", {
  defaultExport: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      if (failNextSetItem) {
        failNextSetItem = false;
        throw new Error("disk full");
      }
      storage.set(k, v);
    },
    removeItem: async (k: string) => void storage.delete(k),
  },
});

// ── In-memory file system ────────────────────────────────────────────────────
const files = new Set<string>();
mock.module("expo-file-system/legacy", {
  namedExports: {
    documentDirectory: "file:///doc/",
    getInfoAsync: async (uri: string) => ({
      exists: files.has(uri) || uri.endsWith("/"),
      isDirectory: uri.endsWith("/"),
      size: 10,
    }),
    makeDirectoryAsync: async () => {},
    copyAsync: async ({ from, to }: { from: string; to: string }) => {
      if (!files.has(from)) throw new Error("source missing");
      files.add(to);
    },
    deleteAsync: async (uri: string) => void files.delete(uri),
  },
});

// ── NetInfo: always online, listeners never fire ─────────────────────────────
mock.module("@react-native-community/netinfo", {
  defaultExport: {
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: true }),
  },
});

// ── Voice agent: controllable transcribe/interpret ───────────────────────────
class VoiceInterpretError extends Error {
  notUnderstood: boolean;
  constructor(message: string, notUnderstood: boolean) {
    super(message);
    this.notUnderstood = notUnderstood;
  }
}
let interpretBehavior: "ok" | "notUnderstood" | "transient" = "ok";
mock.module(lib("voice-agent.ts"), {
  namedExports: {
    VoiceInterpretError,
    transcribeVoiceCommand: async () => "acheter des vis",
    interpretVoiceCommand: async () => {
      if (interpretBehavior === "notUnderstood")
        throw new VoiceInterpretError("Commande non comprise", true);
      if (interpretBehavior === "transient") throw new Error("timeout");
      return { action: "note", title: "acheter des vis" };
    },
  },
});

// ── Executor: counts record creations; simulates target commit ───────────────
const createdNotes: { sourceVoiceCommandId?: string }[] = [];
let executions = 0;
let failRemovePersist = false;
mock.module(lib("voice-command-executor.ts"), {
  namedExports: {
    VOICE_ORIGIN_MARKER: "⚠ Créé par commande vocale — à vérifier",
    executeVoiceIntent: async (params: { sourceVoiceCommandId?: string }) => {
      executions++;
      createdNotes.push({ sourceVoiceCommandId: params.sourceVoiceCommandId });
      if (failRemovePersist) {
        // Simulate: target committed, then the source removal's strict
        // persist fails (armed right after the commit).
        failNextSetItem = true;
      }
      return { createdTaskLocalId: null };
    },
  },
});

// ── Target services (used by startup reconciliation) ─────────────────────────
mock.module(lib("offline-tasks.ts"), {
  namedExports: {
    offlineTaskService: {
      initialize: async () => {},
      getTasks: () => [],
      getTask: () => undefined,
    },
  },
});
mock.module(lib("offline-snags.ts"), {
  namedExports: {
    offlineSnagService: { initialize: async () => {}, getCaptures: () => [] },
  },
});
mock.module(lib("offline-notes.ts"), {
  namedExports: {
    offlineNoteService: {
      initialize: async () => {},
      getNotes: () => createdNotes,
    },
  },
});

// Import the module under test AFTER all mocks are registered (lazily —
// top-level await is unavailable in CJS transform output).
let svc: any;
async function getSvc() {
  if (!svc) {
    ({ offlineVoiceCommandService: svc } = await import(
      lib("offline-voice-commands.ts")
    ));
  }
  return svc;
}

let recCounter = 0;
function newRecording(): string {
  const uri = `file:///rec/original-${++recCounter}.m4a`;
  files.add(uri);
  return uri;
}

async function reset() {
  // Simulate a fresh app state: stop timers, clear all persisted state and
  // in-memory commands (via remove of whatever is left).
  await getSvc();
  svc.destroy();
  for (const cmd of svc.getCommands()) {
    // Force-remove regardless of state for test isolation.
    (svc as any).commands.delete(cmd.localId);
  }
  storage.clear();
  files.clear();
  createdNotes.length = 0;
  executions = 0;
  interpretBehavior = "ok";
  failNextSetItem = false;
  failRemovePersist = false;
}

/** Waits for an expected async end-state (processing is fire-and-forget). */
async function waitUntil(pred: () => boolean, ms = 2000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Simulates an app restart: in-memory command map is dropped, storage kept. */
function simulateRestart() {
  svc.destroy();
  (svc as any).commands.clear();
}

test("happy path: exactly one record created, command removed", async () => {
  await reset();
  await svc.initialize();
  await svc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 3,
  });
  await waitUntil(() => svc.getCommands().length === 0);
  assert.equal(executions, 1);
  assert.equal(createdNotes.length, 1);
  svc.destroy();
});

test("claim persistence failure: claim rejected and rolled back", async () => {
  await reset();
  await svc.initialize();
  interpretBehavior = "transient"; // keep the command queued after add()'s auto-process
  const id = await svc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 3,
  });
  // Wait for the fire-and-forget attempt to fail transiently and re-queue.
  await waitUntil(
    () =>
      svc.getCommand(id)?.status === "queued" &&
      svc.getCommand(id)?.retryCount > 0,
  );
  assert.equal(executions, 0);

  failNextSetItem = true;
  const claimed = await svc.claimForManual(id);
  assert.equal(claimed, false, "unpersisted claim must not report success");
  assert.equal(svc.getCommand(id)?.status, "queued", "claim rolled back");
  svc.destroy();
});

test("target created but source removal persist fails: parked, never re-executed; restart reconciles", async () => {
  await reset();
  await svc.initialize();
  failRemovePersist = true;
  const id = await svc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 3,
  });
  await waitUntil(() => svc.getCommand(id)?.status === "not_understood");
  assert.equal(executions, 1);
  const cmd = svc.getCommand(id);
  assert.equal(cmd!.executionStarted, true);

  // Parked command is not executable again by any path.
  failRemovePersist = false;
  assert.equal(await svc.claimForManual(id), false);
  await svc.processAll();
  assert.equal(executions, 1, "no duplicate execution");

  // App restart: reconciliation matches the provenance-marked record and
  // completes the cleanup instead of re-executing.
  simulateRestart();
  await svc.initialize();
  assert.equal(executions, 1, "reconciliation never re-executes");
  assert.equal(svc.getCommand(id), undefined, "source command cleaned up");
  svc.destroy();
});

test("crash after executionStarted with no local record: parked for manual review", async () => {
  await reset();
  storage.set(
    "ouvro_pending_voice_commands",
    JSON.stringify([
      {
        localId: "voicecmd_x",
        projectId: "p1",
        projectName: "A",
        audioUri: newRecording(),
        audioDuration: 3,
        recordedAt: new Date().toISOString(),
        status: "processing",
        retryCount: 0,
        executionStarted: true,
      },
    ]),
  );
  await svc.initialize();
  const cmd = svc.getCommand("voicecmd_x");
  assert.equal(cmd?.status, "not_understood");
  assert.equal(cmd?.executionStarted, true);
  await svc.processAll();
  assert.equal(executions, 0, "never blindly re-executed");
  assert.equal(await svc.claimForManual("voicecmd_x"), false);
  svc.destroy();
});

test("crash before execution: safely re-queued and processed exactly once", async () => {
  await reset();
  storage.set(
    "ouvro_pending_voice_commands",
    JSON.stringify([
      {
        localId: "voicecmd_y",
        projectId: "p1",
        projectName: "A",
        audioUri: newRecording(),
        audioDuration: 3,
        recordedAt: new Date().toISOString(),
        status: "processing",
        retryCount: 0,
      },
    ]),
  );
  await svc.initialize();
  await waitUntil(() => svc.getCommand("voicecmd_y") === undefined);
  assert.equal(executions, 1);
  svc.destroy();
});

test("concurrent processAll calls: exactly one execution per command", async () => {
  await reset();
  await svc.initialize();
  interpretBehavior = "transient"; // keep the command queued after add()'s auto-process
  const id = await svc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 3,
  });
  await waitUntil(
    () =>
      svc.getCommand(id)?.status === "queued" &&
      svc.getCommand(id)?.retryCount > 0,
  );
  assert.equal(executions, 0);

  interpretBehavior = "ok";
  // Fire many workers concurrently (simulates startup + reconnect + timer).
  await Promise.all([
    svc.processAll(),
    svc.processAll(),
    svc.processAll(),
    svc.processAll(),
  ]);
  await waitUntil(() => svc.getCommand(id) === undefined);
  assert.equal(executions, 1, "single-claimed worker: no duplicate execution");
  assert.equal(createdNotes.length, 1, "exactly one target record");
  svc.destroy();
});

test("not-understood is terminal: kept, never auto-retried", async () => {
  await reset();
  interpretBehavior = "notUnderstood";
  await svc.initialize();
  const id = await svc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 3,
  });
  await waitUntil(() => svc.getCommand(id)?.status === "not_understood");
  interpretBehavior = "ok";
  await svc.processAll();
  assert.equal(executions, 0, "terminal state is not auto-retried");
  assert.equal(svc.getCommand(id)?.status, "not_understood");
  svc.destroy();
});
