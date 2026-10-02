import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseProjectRooms } from "../../../shared/project-rooms";
import { composeSnagLocation } from "../../../shared/snag-location";

describe("ARCHIDOC room reference adapter", () => {
  it("accepts plain labels and mixed structured references without reconstructing identity", () => {
    const rooms = [
      { reference: "SALON", name: "SALON", floor: "", roomNumber: "" },
      {
        reference: "RDC.01.Bureau",
        name: "Bureau",
        floor: "RDC",
        roomNumber: "01",
      },
      { reference: "  Cuisine  ", name: "", floor: "", roomNumber: "" },
    ];
    const parsed = parseProjectRooms({ projectId: "p", rooms }, "p");
    assert.deepEqual(parsed, rooms);
    for (const room of parsed) {
      assert.equal(
        composeSnagLocation(undefined, { ...room, projectId: "p" }, "p"),
        room.reference,
      );
    }
  });

  it("accepts empty metadata independently of reference shape", () => {
    const rooms = [
      { reference: "RDC.01.Bureau", name: "Bureau", floor: "", roomNumber: "" },
      { reference: "SALON", name: "", floor: "", roomNumber: "" },
    ];
    assert.deepEqual(parseProjectRooms({ projectId: "p", rooms }, "p"), rooms);
  });

  it("rejects invalid field types and upstream error payloads rather than hiding them", () => {
    const valid = {
      reference: "SALON",
      name: "SALON",
      floor: "",
      roomNumber: "",
    };
    for (const patch of [
      { reference: "" },
      { reference: "  " },
      { reference: 123 },
      { name: null },
      { floor: null },
      { roomNumber: 1 },
    ]) {
      assert.throws(() =>
        parseProjectRooms(
          { projectId: "p", rooms: [{ ...valid, ...patch }] },
          "p",
        ),
      );
    }
    assert.throws(() =>
      parseProjectRooms({ error: "INVALID_ROOM_REFERENCES" }, "p"),
    );
  });

  it("preserves exact reference and empty name, deduplicating in stored order", () => {
    assert.deepEqual(
      parseProjectRooms(
        {
          projectId: "p",
          rooms: [
            {
              reference: "RDC.01.Entrée",
              name: "",
              floor: "RDC",
              roomNumber: "01",
            },
            {
              reference: "RDC.01.Entrée",
              name: "duplicate",
              floor: "RDC",
              roomNumber: "01",
            },
            {
              reference: " Étage.02 ",
              name: "Chambre",
              floor: "Étage",
              roomNumber: "02",
            },
          ],
        },
        "p",
      ),
      [
        {
          reference: "RDC.01.Entrée",
          name: "",
          floor: "RDC",
          roomNumber: "01",
        },
        {
          reference: " Étage.02 ",
          name: "Chambre",
          floor: "Étage",
          roomNumber: "02",
        },
      ],
    );
  });

  it("rejects mismatched project and malformed references instead of showing an empty list", () => {
    assert.throws(
      () => parseProjectRooms({ projectId: "other", rooms: [] }, "p"),
      /project/,
    );
    assert.throws(
      () =>
        parseProjectRooms(
          {
            projectId: "p",
            rooms: [{ reference: "  ", name: "", floor: "", roomNumber: "" }],
          },
          "p",
        ),
      /item/,
    );
  });
});

describe("location composition and legacy queued selections", () => {
  const selected = { projectId: "p", reference: "RDC.01.Entrée", id: "old-id" };
  it("preserves free text and reference exactly without duplicate prefixes", () => {
    assert.equal(composeSnagLocation("  libre  ", undefined, "p"), "  libre  ");
    assert.equal(
      composeSnagLocation(undefined, selected, "p"),
      selected.reference,
    );
    assert.equal(
      composeSnagLocation(" près de la porte ", selected, "p"),
      "RDC.01.Entrée —  près de la porte ",
    );
    assert.equal(
      composeSnagLocation("RDC.01.Entrée — detail", selected, "p"),
      "RDC.01.Entrée — detail",
    );
  });
  it("does not infer a reference from a legacy canonical id and rejects project mismatch", () => {
    assert.throws(
      () => composeSnagLocation("detail", { projectId: "p", id: "id" }, "p"),
      /ROOM_REFERENCE_UNAVAILABLE/,
    );
    assert.throws(
      () => composeSnagLocation("detail", selected, "other"),
      /different project/,
    );
  });
  it("enforces 500 UTF-16 units on composed and manual text without truncation", () => {
    assert.equal(
      composeSnagLocation("😀".repeat(250), undefined, "p")?.length,
      500,
    );
    assert.throws(
      () => composeSnagLocation("😀".repeat(251), undefined, "p"),
      /500/,
    );
    assert.equal(
      composeSnagLocation(
        "x".repeat(500 - selected.reference.length - 3),
        selected,
        "p",
      )?.length,
      500,
    );
    assert.throws(
      () =>
        composeSnagLocation(
          "x".repeat(500 - selected.reference.length - 2),
          selected,
          "p",
        ),
      /500/,
    );
  });
});
