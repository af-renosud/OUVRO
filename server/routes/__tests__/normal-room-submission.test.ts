import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createSnagsRouter } from "../snags";

test("established snag endpoint preserves both capture types, all media and optional room text", async (t) => {
  const forwarded: Record<string, unknown>[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createSnagsRouter({
      validateArchidocUrl: (_req, res, next) => {
        res.locals.archidocApiUrl = "https://example.invalid";
        next();
      },
      forwardToArchidoc: async (_url, payload) => {
        forwarded.push(payload);
        return { data: { id: "fixture-remote-id", duplicate: true } };
      },
    }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const submit = (body: object) =>
    fetch(`http://127.0.0.1:${address.port}/api/snags/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const media = [
    {
      type: "photo",
      objectPath: "fixture/photo.jpg",
      fileName: "photo.jpg",
      mimeType: "image/jpeg",
    },
    {
      type: "video",
      objectPath: "fixture/video.mp4",
      fileName: "video.mp4",
      mimeType: "video/mp4",
      durationSeconds: 8,
    },
    {
      type: "audio",
      objectPath: "fixture/audio.mp3",
      fileName: "audio.mp3",
      mimeType: "audio/mpeg",
      durationSeconds: 4,
    },
  ];
  const base = {
    localId: "fixture-only",
    projectId: "p",
    title: "Fixture",
    capturedAt: "2026-10-06T09:00:00Z",
    capturedBy: "Fixture",
    media,
  };
  const room = { projectId: "p", reference: " RDC.01.Entrée " };
  try {
    for (const type of ["reserve", "defaut"]) {
      for (const fixture of [
        {
          label: "room only",
          fields: { roomSelection: room },
          expected: room.reference,
        },
        {
          label: "room and manual detail",
          fields: { roomSelection: room, location: " près de la porte " },
          expected: `${room.reference} —  près de la porte `,
        },
        {
          label: "room cleared, manual detail retained",
          fields: { location: " près de la porte " },
          expected: " près de la porte ",
        },
        { label: "no room or detail", fields: {}, expected: undefined },
      ]) {
        await t.test(`${type}: ${fixture.label}`, async () => {
          const response = await submit({ ...base, type, ...fixture.fields });
          assert.equal(response.status, 200);
          const result = await response.json();
          assert.equal(result.localId, base.localId);
          assert.equal(result.duplicate, true);
          const sent = forwarded.at(-1)!;
          assert.equal(sent.type, type);
          assert.equal(sent.location, fixture.expected);
          assert.deepEqual(sent.media, media);
          assert.equal(sent.localId, base.localId);
          assert.equal("roomSelection" in sent, false);
          assert.equal("roomId" in sent, false);
        });
      }
    }
    await t.test("project-mismatched room never reaches upstream", async () => {
      const count = forwarded.length;
      const response = await submit({
        ...base,
        type: "reserve",
        roomSelection: { ...room, projectId: "other" },
      });
      assert.equal(response.status, 400);
      assert.equal(forwarded.length, count);
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
