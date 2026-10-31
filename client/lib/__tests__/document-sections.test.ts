import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseDocumentSnapshot,
  groupDocuments,
  DocumentSnapshotCache,
  documentViewerMetadata,
} from "../document-sections";

const file = (id: string) => ({
  object_id: id,
  object_name: null,
  original_name: "Same.pdf",
  content_type: null,
  size: null,
  project_id: "p",
  category: "05",
  uploaded_at: "2026-10-31",
});
const catalog = [
  {
    project_id: "p",
    id: "general",
    code: "general",
    label: "Documents généraux",
    subsections: [{ id: "a", code: "a", label: "Fichiers", file_ids: ["old"] }],
  },
  {
    project_id: "p",
    id: "mop",
    code: "05",
    label: "Documents Loi MOP",
    subsections: [
      {
        id: "a",
        code: "a",
        label: "Fichiers",
        file_ids: ["loimop.a/b", "old", "missing"],
      },
      { id: "b", code: "b", label: "Fichiers", file_ids: ["loimop.a/b"] },
      { id: "empty", code: "empty", label: "Vide", file_ids: [] },
    ],
  },
];
const snapshot = () =>
  parseDocumentSnapshot(
    { files: [file("old"), file("loimop.a/b")], document_sections: catalog },
    "p",
  );
function storage() {
  const values = new Map<string, string>();
  return {
    values,
    async getItem(k: string) {
      return values.get(k) ?? null;
    },
    async setItem(k: string, v: string) {
      values.set(k, v);
    },
    async removeItem(k: string) {
      values.delete(k);
    },
  };
}
const offline = async (): Promise<never> => {
  throw new Error("offline");
};

test("catalog order, opaque object IDs, repeated memberships and same-name identities", () => {
  const groups = groupDocuments(snapshot(), "p");
  assert.deepEqual(
    groups.map((g) => g.sectionTitle),
    ["Documents généraux", "Documents Loi MOP", "Documents Loi MOP"],
  );
  assert.deepEqual(
    groups.map((g) => g.data.map((f) => f.objectId)),
    [["old"], ["loimop.a/b", "old"], ["loimop.a/b"]],
  );
  assert.equal(new Set(groups.map((g) => g.key)).size, 3);
});
test("null metadata is safe; phase files are not filtered out", () => {
  assert.equal(snapshot().files.length, 2);
  assert.equal(snapshot().files[1].contentType, "");
  assert.equal(snapshot().files[1].size, 0);
});
test("legacy arrays and objects fall back; empty catalogs remain authoritative", () => {
  assert.equal(
    parseDocumentSnapshot([file("old")], "p").documentSections,
    undefined,
  );
  assert.equal(
    parseDocumentSnapshot({ files: [] }, "p").documentSections,
    undefined,
  );
  assert.deepEqual(
    parseDocumentSnapshot({ files: [], document_sections: [] }, "p")
      .documentSections,
    [],
  );
});
test("project isolation applies to files and catalog", () => {
  const data = parseDocumentSnapshot(
    {
      files: [{ ...file("other"), project_id: "other" }],
      document_sections: catalog,
    },
    "other",
  );
  assert.deepEqual(data.documentSections, []);
  assert.deepEqual(groupDocuments(snapshot(), "other"), []);
});
test("cache survives a new instance with metadata; refresh replaces removed files and labels", async () => {
  const s = storage();
  await new DocumentSnapshotCache(s).load("p", async () => snapshot());
  const cache = new DocumentSnapshotCache(s);
  const restored = await cache.load("p", offline);
  assert.equal(restored.fromCache, true);
  assert.deepEqual(restored.documentSections, catalog);
  await cache.load("p", async () =>
    parseDocumentSnapshot(
      { files: [], document_sections: [{ ...catalog[0], label: "Renommé" }] },
      "p",
    ),
  );
  const latest = await cache.load("p", offline);
  assert.equal(latest.files.length, 0);
  assert.equal(latest.documentSections?.[0].label, "Renommé");
  await assert.rejects(cache.load("other", offline));
});
test("authorization denial clears cached documents and prevents fallback", async () => {
  const s = storage();
  const cache = new DocumentSnapshotCache(s);
  await cache.load("p", async () => snapshot());
  await assert.rejects(
    cache.load("p", async () => {
      throw Object.assign(new Error("denied"), { status: 403 });
    }),
  );
  assert.equal(s.values.size, 0);
  await assert.rejects(cache.load("p", offline));
});
test("persistence failure is explicit and concurrent refreshes share one request", async () => {
  const s = storage();
  s.setItem = async () => {
    throw new Error("full");
  };
  const cache = new DocumentSnapshotCache(s);
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return snapshot();
  };
  const [a, b] = await Promise.all([
    cache.load("p", fetcher),
    cache.load("p", fetcher),
  ]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(a.persisted, false);
});
test("fresh detail metadata supports inline PDFs/images and safe external links", () => {
  const f = snapshot().files[0];
  assert.equal(
    documentViewerMetadata(f, {
      freshUrl: "https://example.com/new-signature",
      contentType: "application/pdf",
      originalName: "Document",
    }).contentType,
    "application/pdf",
  );
  assert.equal(
    documentViewerMetadata(f, {
      freshUrl: "data:image/png;base64,AAAA",
      contentType: null,
      originalName: "Inline",
    }).contentType,
    "image/png",
  );
  assert.equal(
    documentViewerMetadata(f, {
      freshUrl: "data:application/pdf;base64,AAAA",
      contentType: null,
      originalName: "Inline",
    }).contentType,
    "application/pdf",
  );
  assert.throws(() =>
    documentViewerMetadata(f, {
      freshUrl: "javascript:alert(1)",
      contentType: null,
      originalName: "",
    }),
  );
  assert.throws(() =>
    documentViewerMetadata(f, {
      freshUrl: "data:text/html;base64,AAAA",
      contentType: null,
      originalName: "",
    }),
  );
});
