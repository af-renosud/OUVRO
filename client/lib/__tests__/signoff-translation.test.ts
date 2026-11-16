import { test } from "node:test";
import assert from "node:assert/strict";
import { translateSignoffDescription } from "../signoff-translation";

test("translation requests French only, without dispatching a sign-off", async () => {
  const calls: string[] = [];
  const request: typeof fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.credentials, "omit");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      text: "Check the 30 cm margin.",
      targetLanguage: "French",
    });
    return Response.json({ translation: "Vérifier la marge de 30 cm." });
  };
  assert.equal(
    await translateSignoffDescription(
      "https://example.test",
      "Check the 30 cm margin.",
      request,
    ),
    "Vérifier la marge de 30 cm.",
  );
  assert.deepEqual(calls, ["https://example.test/api/translate"]);
});

test("empty input never calls server", async () => {
  await assert.rejects(
    translateSignoffDescription("https://example.test", " ", async () => {
      throw new Error("Must not call");
    }),
    /Enter a description/,
  );
});

test("failed, empty, invalid and oversized responses cannot replace text", async () => {
  for (const response of [
    new Response("offline", { status: 503 }),
    Response.json({ translation: "" }),
    Response.json({ translation: 12 }),
    Response.json({ translation: "x".repeat(30001) }),
  ]) {
    await assert.rejects(
      translateSignoffDescription(
        "https://example.test",
        "Original",
        async () => response,
      ),
    );
  }
});
