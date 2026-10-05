import { Buffer } from "node:buffer";
// Dependency-free queue contract tests. No network or live service calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const records = new Map();
let failAddName;
let failGetName;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    onLine: true,
    locks: {
      request: async (_name, options, callback) =>
        (typeof options === "function" ? options : callback)({
          name: "test-lock",
        }),
    },
  },
});
globalThis.window = { addEventListener() {} };
globalThis.BroadcastChannel = undefined;
globalThis.indexedDB = {
  open() {
    const open = {};
    queueMicrotask(() => {
      open.result = {
        transaction() {
          const tx = {};
          const operation = (fn) => {
            const req = {};
            queueMicrotask(() => {
              try {
                req.result = fn();
                req.onsuccess?.();
                tx.oncomplete?.();
              } catch (error) {
                tx.error = error;
                tx.onerror?.();
              }
            });
            return req;
          };
          tx.objectStore = () => ({
            get: (id) =>
              operation(() => {
                if (failGetName)
                  throw Object.assign(new Error("private read failure"), {
                    name: failGetName,
                  });
                return structuredClone(records.get(id));
              }),
            getAll: () =>
              operation(() =>
                [...records.values()].map((r) => structuredClone(r)),
              ),
            put: (r) =>
              operation(() => {
                records.set(r.localId, structuredClone(r));
                return r.localId;
              }),
            add: (r) =>
              operation(() => {
                if (failAddName)
                  throw Object.assign(
                    new Error("private content must never appear"),
                    { name: failAddName },
                  );
                if (records.has(r.localId)) throw new Error("duplicate");
                records.set(r.localId, structuredClone(r));
                return r.localId;
              }),
          });
          return tx;
        },
      };
      open.onsuccess();
    });
    return open;
  },
};
const source = await readFile(new URL("./queue.js", import.meta.url), "utf8");
const {
  Dispatcher,
  CaptureError,
  saveRecord,
  validRecord,
  responseError,
  localSaveDiagnostic,
} = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);
const fixture = (stage = "upload") => {
  const localId = randomUUID();
  return {
    localId,
    projectId: "approved-project",
    blob: new Blob(["synthetic bytes"], { type: "image/jpeg" }),
    fileName: "field-photo.jpg",
    contentType: "image/jpeg",
    sha256: "a".repeat(64),
    fields: {
      localId,
      type: "defaut",
      title: "Window reveal",
      capturedAt: "2026-10-02T12:00:00.000Z",
      severity: "minor",
      location: "ROOM-02",
    },
    stage,
    state: "queued",
    attempts: 0,
    createdAt: 1,
    nextAttemptAt: 0,
  };
};
const grant = {
  uploadURL: "https://storage.invalid/signed-test",
  expiresAt: "2035-01-01T00:00:00Z",
  method: "PUT",
  headers: { "Content-Type": "image/jpeg" },
};
const receipt = { archidocSnagId: "receipt-test", duplicate: false };
async function run(record, request, opts = {}) {
  records.clear();
  await saveRecord(record);
  if (opts.secondRecord) await saveRecord(opts.secondRecord);
  let ready = true;
  const dispatcher = new Dispatcher({
    request,
    access: () => ({
      ready,
      projectId: record.projectId,
      testLocalId: opts.unconfigured ? undefined : record.localId,
      manualRetryOnly: opts.manualRetryOnly,
      singleAttemptOnly: opts.singleAttemptOnly,
    }),
    changed: async () => {},
    paused: (code) => {
      ready = false;
      opts.paused?.(code);
    },
    roomInvalid: async () => opts.roomInvalid?.(),
    message: () => {},
  });
  dispatcher.kick();
  for (let i = 0; i < 100 && dispatcher.running; i++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(dispatcher.running, false, "dispatch completes without polling");
  opts.inspect?.(dispatcher);
  dispatcher.stop();
  return records.get(record.localId);
}
test("photo-only contract excludes extra submission fields and secret storage", () => {
  assert.equal(validRecord(fixture()), true);
  const invalid = fixture();
  invalid.fields.media = [];
  assert.equal(validRecord(invalid), false);
  const secret = fixture();
  secret.uploadTicket = "must-not-be-stored";
  assert.equal(validRecord(secret), false);
});

test("local diagnostics preserve exact storage exception name, not private messages", async () => {
  for (const name of [
    "QuotaExceededError",
    "DataCloneError",
    "ConstraintError",
    "SecurityError",
  ]) {
    failAddName = name;
    try {
      await assert.rejects(saveRecord(fixture()), (error) => {
        assert.deepEqual(localSaveDiagnostic(error), { stage: "write", name });
        assert.ok(
          !JSON.stringify(localSaveDiagnostic(error)).includes("private"),
        );
        return true;
      });
    } finally {
      failAddName = undefined;
    }
  }
});

test("normal drafts save and read back without rewriting retained test records", async () => {
  const r = { ...fixture(), workflow: "photo-defaut" };
  r.fields.title = "Cracked frame";
  await saveRecord(r);
  assert.deepEqual(records.get(r.localId), r);
  await assert.rejects(saveRecord(r));
  assert.deepEqual(records.get(r.localId), r);
});

test("post-commit readback failure is distinguished from a failed write and retains the record", async () => {
  const r = { ...fixture(), workflow: "photo-defaut" };
  failGetName = "UnknownError";
  try {
    await assert.rejects(saveRecord(r), (error) => {
      assert.deepEqual(localSaveDiagnostic(error), {
        stage: "readback",
        name: "UnknownError",
      });
      return true;
    });
    assert.deepEqual(records.get(r.localId), r);
  } finally {
    failGetName = undefined;
  }
  await assert.rejects(saveRecord(r));
  assert.deepEqual(records.get(r.localId), r);
});

test("only the nominated record dispatches; other queued records remain untouched", async () => {
  const nominated = fixture("submit");
  const unrelated = fixture("submit");
  const sent = [];
  const result = await run(
    nominated,
    async (_path, body) => {
      sent.push(body.localId);
      return receipt;
    },
    { secondRecord: unrelated },
  );
  assert.deepEqual(sent, [nominated.localId]);
  assert.equal(result.state, "acknowledged");
  assert.deepEqual(records.get(unrelated.localId), unrelated);
});

test("missing nominated ID sends nothing and does not spend retries", async () => {
  const nominated = fixture("submit");
  const result = await run(
    nominated,
    async () => {
      assert.fail("No network request is permitted");
    },
    { unconfigured: true },
  );
  assert.deepEqual(result, nominated);
});

test("normal submissions with uncertain outcomes wait for explicit same-ID retry", async () => {
  const r = fixture("submit");
  let calls = 0;
  const result = await run(
    r,
    async () => {
      calls++;
      throw new CaptureError(0);
    },
    { manualRetryOnly: true },
  );
  assert.equal(calls, 1);
  assert.equal(result.state, "retry");
  assert.equal(result.localId, r.localId);
  assert.equal(result.stage, "submit");
  assert.deepEqual(result.fields, r.fields);
});
test("submit checkpoint replay never requests another upload", async () => {
  const r = fixture("submit");
  const calls = [];
  const result = await run(r, async (path, fields) => {
    calls.push(path);
    assert.deepEqual(fields, r.fields);
    return { ...receipt, duplicate: true };
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/snags$/);
  assert.equal(result.state, "acknowledged");
});

test("single live attempt cannot resume automatically or from a second tab after uncertainty", async () => {
  const r = fixture("submit");
  r.attempts = 1;
  r.state = "sending";
  const result = await run(
    r,
    async () => {
      assert.fail("A previous attempt must be reconciled before replay");
    },
    { singleAttemptOnly: true },
  );
  assert.deepEqual(result, r);
});
test("exact photo PUT omits credentials and submission checkpoint is durable", async () => {
  const r = fixture();
  let put = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, grant.uploadURL);
    assert.equal(options.credentials, "omit");
    assert.equal(options.method, "PUT");
    assert.deepEqual(options.headers, grant.headers);
    assert.equal(await options.body.text(), await r.blob.text());
    put = true;
    return { ok: true };
  };
  const result = await run(r, async (path) => {
    if (path.endsWith("/uploads")) return grant;
    assert.equal(put, true);
    assert.equal(records.get(r.localId).stage, "submit");
    return receipt;
  });
  assert.equal(result.state, "acknowledged");
  assert.equal("uploadURL" in result, false);
  assert.equal("uploadTicket" in result, false);
});
test("ambiguous submission preserves immutable fields and submit checkpoint", async () => {
  const r = fixture("submit");
  const result = await run(r, async () => {
    throw new CaptureError(0);
  });
  assert.equal(result.stage, "submit");
  assert.equal(result.state, "queued");
  assert.deepEqual(result.fields, r.fields);
  assert.equal(result.localId, r.localId);
  assert.equal(result.attempts, 1);
});
test("explicit expiry response returns to upload without changing the ID", async () => {
  const r = fixture("submit");
  const result = await run(r, async () => {
    throw new CaptureError(409, "UPLOAD_EXPIRED");
  });
  assert.equal(result.stage, "upload");
  assert.equal(result.localId, r.localId);
});
test("authentication failure pauses dispatch without refreshing authorization", async () => {
  let paused = 0;
  let requests = 0;
  const result = await run(
    fixture("submit"),
    async () => {
      requests++;
      throw new CaptureError(403);
    },
    { paused: () => paused++ },
  );
  assert.equal(paused, 1);
  assert.equal(requests, 1);
  assert.equal(result.reason, "AUTH");
});
test("conflicts and invalid rooms are retained and stopped", async () => {
  const conflict = await run(fixture("submit"), async () => {
    throw new CaptureError(409, "IDEMPOTENCY_CONFLICT");
  });
  assert.equal(conflict.state, "blocked");
  let reloaded = 0;
  const room = await run(
    fixture("submit"),
    async () => {
      throw new CaptureError(422, "ROOM_NOT_IN_PROJECT");
    },
    { roomInvalid: () => reloaded++ },
  );
  assert.equal(room.state, "blocked");
  assert.equal(reloaded, 1);
});
test("fifth failure stops automatic retries and respects Retry-After", async () => {
  const r = fixture("submit");
  r.attempts = 4;
  const before = Date.now();
  const result = await run(r, async () => {
    throw new CaptureError(429, "REQUEST_FAILED", 90000);
  });
  assert.equal(result.state, "retry");
  assert.equal(result.attempts, 5);
  assert.ok(result.nextAttemptAt >= before + 90000);
});
test("acknowledged captures are never replayed", async () => {
  const r = fixture("submit");
  r.state = "acknowledged";
  let calls = 0;
  const result = await run(r, async () => {
    calls++;
    return receipt;
  });
  assert.equal(calls, 0);
  assert.equal(result.state, "acknowledged");
});
test("missing Web Locks fails closed without making requests", async () => {
  const locks = navigator.locks;
  navigator.locks = undefined;
  let calls = 0;
  try {
    await run(fixture(), async () => {
      calls++;
      return grant;
    });
  } finally {
    navigator.locks = locks;
  }
  assert.equal(calls, 0);
});

for (const stage of ["upload", "submit"]) {
  for (const code of [
    "CAPTURE_PILOT_DISABLED",
    "CAPTURE_NOT_AVAILABLE",
    "CAPTURE_DISPATCH_PAUSED",
  ]) {
    test(`${code} at ${stage} pauses intact records without spending retries`, async () => {
      const original = fixture(stage);
      original.attempts = 3;
      const second = fixture();
      second.createdAt = 2;
      let calls = 0;
      const error = await responseError(
        new Response(JSON.stringify({ error: code }), { status: 503 }),
      );
      assert.equal(error.code, code);
      const result = await run(
        original,
        async () => {
          calls++;
          throw error;
        },
        {
          secondRecord: second,
          paused: (reason) =>
            assert.equal(
              reason,
              code === "CAPTURE_DISPATCH_PAUSED"
                ? code
                : "CAPTURE_PILOT_DISABLED",
            ),
          inspect: (dispatcher) => assert.equal(dispatcher.timer, null),
        },
      );
      assert.equal(calls, 1);
      assert.equal(result.attempts, 3);
      assert.equal(result.state, "queued");
      assert.equal(
        result.reason,
        code === "CAPTURE_DISPATCH_PAUSED" ? code : "CAPTURE_PILOT_DISABLED",
      );
      assert.equal(result.stage, stage);
      assert.equal(result.nextAttemptAt, 0);
      for (const key of [
        "localId",
        "fields",
        "fileName",
        "contentType",
        "sha256",
      ])
        assert.deepEqual(result[key], original[key]);
      assert.deepEqual(
        await result.blob.arrayBuffer(),
        await original.blob.arrayBuffer(),
      );
      assert.equal(records.get(second.localId).attempts, 0);
      if (stage === "submit") {
        const resumed = await run(result, async () => receipt);
        assert.equal(resumed.state, "acknowledged");
        assert.equal(resumed.localId, original.localId);
      }
    });
  }
}
