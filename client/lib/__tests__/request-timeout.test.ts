import test from "node:test";
import assert from "node:assert/strict";
import { withRequestTimeout } from "../request-timeout";

test("returns successful read data", async () => {
  assert.deepEqual(
    await withRequestTimeout(async () => ({ projects: [] }), 100),
    { projects: [] },
  );
});

test("preserves request errors", async () => {
  const error = new Error("unauthorized");
  await assert.rejects(
    withRequestTimeout(async () => {
      throw error;
    }, 100),
    error,
  );
});

test("terminates a hanging read and aborts transport", async () => {
  let signal: AbortSignal | undefined;
  await assert.rejects(
    withRequestTimeout((s) => {
      signal = s;
      return new Promise(() => {});
    }, 10),
    /taking too long/,
  );
  assert.equal(signal?.aborted, true);
});

test("deadline also covers a stalled response body", async () => {
  await assert.rejects(
    withRequestTimeout(async () => {
      const response = { json: () => new Promise(() => {}) };
      return await response.json();
    }, 10),
    /taking too long/,
  );
});
