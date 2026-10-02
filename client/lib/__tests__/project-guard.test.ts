/**
 * Guards the "no queue item without a project" invariant.
 *
 * ARCHIDOC rejects every intake without a projectId, so an item enqueued
 * without one can never sync. These tests cover the enqueue-time guard
 * and the repair transform used by the Queue screen's "Assign project"
 * action.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  requireProjectId,
  isMissingProjectId,
  applyProjectAssignment,
  MissingProjectError,
} from "../project-guard";

test("isMissingProjectId detects missing/empty/non-string ids", () => {
  assert.equal(isMissingProjectId(undefined), true);
  assert.equal(isMissingProjectId(null), true);
  assert.equal(isMissingProjectId(""), true);
  assert.equal(isMissingProjectId("   "), true);
  assert.equal(isMissingProjectId(42), true);
  assert.equal(isMissingProjectId("427bb44f"), false);
});

test("requireProjectId throws a user-facing MissingProjectError", () => {
  assert.throws(() => requireProjectId("", "observation"), MissingProjectError);
  assert.throws(
    () => requireProjectId(undefined, "DQE"),
    (err: unknown) => {
      assert.ok(err instanceof MissingProjectError);
      assert.equal(err.name, "MissingProjectError");
      assert.match(err.message, /Aucun projet/);
      return true;
    },
  );
});

test("requireProjectId returns the trimmed id when valid", () => {
  assert.equal(requireProjectId("  abc-123  ", "test"), "abc-123");
});

test("applyProjectAssignment repairs a stuck item and resets sync bookkeeping", () => {
  const item = {
    projectId: "",
    projectName: "Unknown Project",
    archidocProjectId: "",
    syncState: "failed",
    retryCount: 7,
    lastSyncError: "projectId is required",
    modifiedAt: "2026-07-22T10:00:00.000Z",
  };
  const now = "2026-08-11T12:00:00.000Z";
  applyProjectAssignment(
    item,
    { projectId: "proj-1", projectName: "JACKSON (AUTIGNAC) 1231" },
    now,
  );
  assert.equal(item.projectId, "proj-1");
  assert.equal(item.projectName, "JACKSON (AUTIGNAC) 1231");
  assert.equal(item.syncState, "pending");
  assert.equal(item.retryCount, 0);
  assert.equal(item.lastSyncError, undefined);
  assert.equal(item.modifiedAt, now);
});

test("applyProjectAssignment updates archidocProjectId when present", () => {
  const item = {
    projectId: "old",
    projectName: "P",
    archidocProjectId: "old",
    syncState: "pending",
    retryCount: 0,
    modifiedAt: "",
  };
  applyProjectAssignment(
    item,
    { projectId: "new-id", projectName: "P2" },
    "now",
  );
  assert.equal(item.archidocProjectId, "new-id");
});

test("applyProjectAssignment keeps existing name if assignment name is empty", () => {
  const item = {
    projectId: "",
    projectName: "Kept Name",
    syncState: "failed",
    retryCount: 3,
    lastSyncError: "x",
    modifiedAt: "",
  };
  applyProjectAssignment(item, { projectId: "id-1", projectName: "" }, "now");
  assert.equal(item.projectName, "Kept Name");
});

test("applyProjectAssignment rejects an invalid assignment id", () => {
  const item = {
    projectId: "",
    projectName: "P",
    syncState: "failed",
    retryCount: 1,
    modifiedAt: "",
  };
  assert.throws(
    () =>
      applyProjectAssignment(
        item,
        { projectId: "  ", projectName: "P" },
        "now",
      ),
    MissingProjectError,
  );
  // Item untouched on failure
  assert.equal(item.projectId, "");
  assert.equal(item.retryCount, 1);
});

test("applyProjectAssignment does not reset a completed item's sync state", () => {
  const item = {
    projectId: "old",
    projectName: "P",
    syncState: "complete",
    retryCount: 0,
    modifiedAt: "",
  };
  applyProjectAssignment(item, { projectId: "new", projectName: "P" }, "now");
  assert.equal(item.syncState, "complete");
});
