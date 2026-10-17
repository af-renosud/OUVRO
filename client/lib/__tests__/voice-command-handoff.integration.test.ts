/**
 * Integration fault-injection tests for the voice-command → task hand-off,
 * using the REAL task service and REAL executor (only platform modules and
 * the AI agent are mocked). Verifies the durable hand-off guarantee:
 * exactly one finalized task, no lost or duplicated command, across
 * storage failures and simulated restarts.
 *
 * Run with:
 *   node --experimental-test-module-mocks --import tsx --test client/lib/__tests__/voice-command-handoff.integration.test.ts
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const lib = (f: string) => pathToFileURL(path.resolve(__dirname, "..", f)).href;
// Explicitly open the boundary in this isolated hand-off fixture; never query
// the running environment to decide whether a deterministic unit test runs.
mock.module(lib("capture-dispatch-policy.ts"), {
  namedExports: { legacyCaptureDispatchAllowed: async () => true },
});

(globalThis as any).__DEV__ = false;

// ── In-memory AsyncStorage with per-key failure injection ────────────────────
const storage = new Map<string, string>();
let failSetItemForKey: string | null = null;
mock.module("@react-native-async-storage/async-storage", {
  defaultExport: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      if (failSetItemForKey === k) {
        failSetItemForKey = null;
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

// ── NetInfo: offline so the task service never attempts a real sync ──────────
// (the voice service checks connectivity through its own isOnline; we keep
// it online via a switchable flag)
let online = true;
mock.module("@react-native-community/netinfo", {
  defaultExport: {
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: online }),
  },
});

// ── Voice agent mocked: deterministic task intent ────────────────────────────
class VoiceInterpretError extends Error {
  notUnderstood: boolean;
  constructor(message: string, notUnderstood: boolean) {
    super(message);
    this.notUnderstood = notUnderstood;
  }
}
mock.module(lib("voice-agent.ts"), {
  namedExports: {
    VoiceInterpretError,
    transcribeVoiceCommand: async () => "commander les fenêtres du R+1",
    interpretVoiceCommand: async () => ({
      action: "task",
      title: "Commander les fenêtres du R+1",
      priority: "high",
    }),
  },
});

// ── Non-task target services mocked (unused by the task intent) ──────────────
mock.module(lib("offline-snags.ts"), {
  namedExports: {
    offlineSnagService: {
      initialize: async () => {},
      getCaptures: () => [],
      addCapture: async () => "x",
      syncAllPending: async () => {},
    },
  },
});
mock.module(lib("offline-notes.ts"), {
  namedExports: {
    offlineNoteService: {
      initialize: async () => {},
      getNotes: () => [],
      addNote: async () => "x",
      syncAllPending: async () => {},
    },
  },
});

// query-client: avoid EXPO_PUBLIC_DOMAIN requirement if sync is attempted.
mock.module(lib("query-client.ts"), {
  namedExports: {
    getApiUrl: () => "http://localhost:9",
    apiRequest: async () => {
      throw new Error("network unavailable in test");
    },
    getQueryFn: () => async () => null,
    queryClient: {},
  },
});

const TASKS_KEY = "ouvro_pending_tasks";
const VOICE_KEY = "ouvro_pending_voice_commands";

let voiceSvc: any;
let taskSvc: any;
async function services() {
  if (!voiceSvc) {
    ({ offlineVoiceCommandService: voiceSvc } = await import(
      lib("offline-voice-commands.ts")
    ));
    ({ offlineTaskService: taskSvc } = await import(lib("offline-tasks.ts")));
  }
  return { voiceSvc, taskSvc };
}

let recCounter = 0;
function newRecording(): string {
  const uri = `file:///rec/cmd-${++recCounter}.m4a`;
  files.add(uri);
  return uri;
}

async function reset() {
  await services();
  voiceSvc.destroy();
  taskSvc.destroy?.();
  (voiceSvc as any).commands.clear();
  (taskSvc as any).tasks.clear();
  (taskSvc as any).isInitialized = false;
  storage.clear();
  files.clear();
  failSetItemForKey = null;
  online = true;
}

function simulateRestart() {
  voiceSvc.destroy();
  taskSvc.destroy?.();
  (voiceSvc as any).commands.clear();
  (taskSvc as any).tasks.clear();
  (taskSvc as any).isInitialized = false;
}

async function waitUntil(pred: () => boolean, ms = 3000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const voiceTasks = () =>
  taskSvc.getTasks().filter((t: any) => t.sourceVoiceCommandId);

test("task intent happy path: exactly one accepted task with marker, command removed", async () => {
  await reset();
  await voiceSvc.initialize();
  await voiceSvc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 4,
  });
  await waitUntil(() => voiceSvc.getCommands().length === 0);

  const tasks = voiceTasks();
  assert.equal(tasks.length, 1, "exactly one task created");
  const task = tasks[0];
  assert.equal(task.transcription, "commander les fenêtres du R+1");
  assert.ok(
    task.editedTranscription.includes(
      "⚠ Créé par commande vocale — à vérifier",
    ),
  );
  // Finalized in a single durable write — never a half-finalized "pending".
  assert.notEqual(task.syncState, "pending");
  // Persisted durably, not just in memory.
  const persisted = JSON.parse(storage.get(TASKS_KEY)!);
  assert.equal(persisted.filter((t: any) => t.sourceVoiceCommandId).length, 1);
  assert.equal(persisted[0].editedTranscription, task.editedTranscription);
  voiceSvc.destroy();
});

test("task persistence fails at creation: full rollback, command stays queued, no orphan task", async () => {
  await reset();
  await voiceSvc.initialize();
  // Fail the strict addTask persist (single atomic write incl. acceptance).
  failSetItemForKey = TASKS_KEY;
  const id = await voiceSvc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 4,
  });
  await waitUntil(() => {
    const c = voiceSvc.getCommand(id);
    return !!c && c.status === "queued" && c.retryCount > 0;
  });
  assert.equal(voiceTasks().length, 0, "no in-memory orphan task");
  assert.equal(
    JSON.parse(storage.get(TASKS_KEY) || "[]").filter(
      (t: any) => t.sourceVoiceCommandId,
    ).length,
    0,
    "no persisted orphan task",
  );
  const cmd = voiceSvc.getCommand(id);
  assert.equal(cmd.executionStarted, false, "retryable after rollback");

  // Retry succeeds: exactly one task, command removed — no duplicates.
  await voiceSvc.processAll();
  await waitUntil(() => voiceSvc.getCommand(id) === undefined);
  assert.equal(voiceTasks().length, 1);
  voiceSvc.destroy();
});

test("crash between task commit and source removal: restart reconciles, no duplicate task", async () => {
  await reset();
  // Build the exact crash-window persisted state by running a real hand-off,
  // then re-inserting the source command into storage as if the app died
  // right before its removal was persisted.
  await voiceSvc.initialize();
  const id = await voiceSvc.add({
    projectId: "p1",
    projectName: "A",
    audioUri: newRecording(),
    audioDuration: 4,
  });
  await waitUntil(() => voiceSvc.getCommands().length === 0);
  assert.equal(voiceTasks().length, 1);

  const crashAudio = newRecording();
  storage.set(
    VOICE_KEY,
    JSON.stringify([
      {
        localId: id, // the created task carries this provenance id
        projectId: "p1",
        projectName: "A",
        audioUri: crashAudio,
        audioDuration: 4,
        recordedAt: new Date().toISOString(),
        status: "processing",
        retryCount: 0,
        executionStarted: true,
      },
    ]),
  );

  // First restart: the reconciliation's strict removal persist FAILS —
  // both metadata and media must be retained, and nothing re-executed.
  simulateRestart();
  failSetItemForKey = VOICE_KEY;
  await voiceSvc.initialize();
  const retained = voiceSvc.getCommand(id);
  assert.ok(retained, "command retained when reconciliation persist fails");
  assert.equal(retained.executionStarted, true, "still parked, non-executable");
  assert.ok(
    files.has(crashAudio),
    "audio file NOT deleted before durable removal",
  );
  assert.equal(voiceTasks().length, 1, "no duplicate execution");
  await voiceSvc.processAll();
  assert.equal(
    voiceTasks().length,
    1,
    "worker never touches the parked command",
  );

  // Second restart: storage healthy — reconciliation completes the cleanup.
  simulateRestart();
  await voiceSvc.initialize();
  await taskSvc.initialize();
  assert.equal(
    voiceSvc.getCommands().length,
    0,
    "source command cleaned up on restart",
  );
  assert.equal(
    voiceTasks().length,
    1,
    "exactly one task after restart — no duplicate",
  );
  assert.ok(!files.has(crashAudio), "audio deleted only after durable removal");
  voiceSvc.destroy();
  taskSvc.destroy?.();
});
