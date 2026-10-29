import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { invalidateRoomQueries } from "../room-query-invalidation";

test("revocation cancels an active room read without destroying its observed query", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const key = ["archidoc-project-rooms", "p"];
  let reads = 0;
  let aborted = false;
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: ({ signal }) => {
      reads++;
      signal.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise<never>(() => {});
    },
  });
  const stop = observer.subscribe(() => {});
  const original = client.getQueryCache().find({ queryKey: key });
  client.setQueryData(["archidoc-project-rooms", "inactive"], ["private"]);
  try {
    invalidateRoomQueries(client);
    await Promise.resolve();
    assert.equal(aborted, true);
    assert.equal(client.getQueryCache().find({ queryKey: key }), original);
    assert.equal(client.getQueryState(key)?.fetchStatus, "idle");
    assert.equal(
      client.getQueryData(["archidoc-project-rooms", "inactive"]),
      undefined,
    );
    observer.setOptions(observer.options);
    assert.equal(reads, 1, "a render must not restart the denied query");
  } finally {
    stop();
    client.clear();
  }
});
