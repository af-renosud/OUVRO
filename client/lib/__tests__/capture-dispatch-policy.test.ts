import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readLegacyDispatchPermission } from "../capture-dispatch-policy";

test("legacy queue dispatch requires an explicit open server boundary", async () => {
  for (const signal of ["true", "", "invalid"]) {
    assert.equal(
      await readLegacyDispatchPermission(
        async () =>
          new Response(null, { headers: { "X-Ouvro-Pilot-Boundary": signal } }),
      ),
      false,
    );
  }
  assert.equal(
    await readLegacyDispatchPermission(async () => new Response(null)),
    false,
  );
  assert.equal(
    await readLegacyDispatchPermission(async () => {
      throw new Error("offline");
    }),
    false,
  );
  assert.equal(
    await readLegacyDispatchPermission(
      async () =>
        new Response(null, {
          status: 503,
          headers: { "X-Ouvro-Pilot-Boundary": "false" },
        }),
    ),
    false,
  );
  assert.equal(
    await readLegacyDispatchPermission(
      async () =>
        new Response(null, { headers: { "X-Ouvro-Pilot-Boundary": "false" } }),
    ),
    true,
  );
});

test("all legacy queue item dispatchers pause before changing queued records", () => {
  for (const [name, method] of [
    ["offline-sync", "startSync"],
    ["offline-sync", "syncObservation"],
    ["offline-snags", "syncCapture"],
    ["offline-dqe", "syncCapture"],
    ["offline-tasks", "syncTask"],
    ["offline-notes", "syncNote"],
    ["offline-annotations", "syncAnnotation"],
    ["offline-voice-commands", "processOne"],
  ]) {
    const source = readFileSync(
      new URL(`../${name}.ts`, import.meta.url),
      "utf8",
    );
    assert.match(
      source,
      new RegExp(
        `async ${method}\\([^)]*\\): Promise<void> \\{\\s*if \\(!\\(await legacyCaptureDispatchAllowed\\(\\)\\)\\) return;`,
      ),
    );
  }
});
