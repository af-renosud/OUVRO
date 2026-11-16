import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SignoffStore,
  type SignoffDraft,
  type SignoffTransport,
} from "../signoff-store";
import {
  payloadFixture,
  signoffFixture,
} from "../../../shared/signoffs-fixtures";
import {
  canSendSignoff,
  signoffStatus,
  signoffPlainText,
} from "../../../shared/signoffs";
const failure = (status: number) =>
  Object.assign(new Error("test failure"), { status });

test("failed attachment resumes frozen original after restart, without a replacement", async () => {
  const f = setup();
  f.draft.files = [
    {
      id: "photo_123",
      uri: "file:///retained.jpg",
      name: "photo.jpg",
      mimeType: "image/jpeg",
      size: 10,
    },
  ];
  const upload = f.api.upload;
  f.api.upload = async () => {
    throw new Error("Upload interrupted");
  };
  await f.store.saveDraft(f.draft);
  await assert.rejects(
    f.store.submit(f.draft.localId, true),
    /Upload interrupted/,
  );
  const saved = (await f.store.get(f.draft.localId))!;
  assert.equal(saved.frozen, true);
  assert.equal(saved.attempted, false);
  assert.equal(f.counts().creates, 0);
  await assert.rejects(
    f.store.saveDraft({ ...saved, files: [] }),
    /cannot be edited/,
  );
  const authority = saved.authority;
  f.api.freezeAuthority = async () => {
    throw new Error("Must retain original authority");
  };
  f.api.upload = upload;
  let sentKey = "";
  const create = f.api.create;
  f.api.create = async (project, payload, signed) => {
    assert.equal(project, saved.projectId);
    assert.equal(signed, authority);
    assert.equal(payload.send_now, true);
    sentKey = payload.request_key;
    return create(project, payload, signed);
  };
  const resumed = await new SignoffStore(f.storage, f.api).submit(
    saved.localId,
    true,
  );
  assert.equal(sentKey, saved.payload.request_key);
  assert.ok(resumed.remote);
  assert.equal(f.counts().creates, 1);
});
function setup() {
  const data = new Map<string, string>();
  const storage = {
    async getItem(k: string) {
      return data.get(k) ?? null;
    },
    async getAllKeys() {
      return [...data.keys()];
    },
    async setItem(k: string, v: string) {
      data.set(k, v);
    },
  };
  let creates = 0,
    uploads = 0,
    sends = 0;
  const api: SignoffTransport = {
    async freezeAuthority() {
      return "signed-fixture-authority";
    },
    async lookup() {
      throw failure(404);
    },
    async detail() {
      return signoffFixture();
    },
    async create(_p, payload) {
      creates++;
      return {
        ...signoffFixture(),
        delivery_status: payload.send_now ? "sent" : "pending",
      };
    },
    async send() {
      sends++;
      return { ...signoffFixture(), delivery_status: "sent" };
    },
    async upload() {
      uploads++;
      return {
        type: "file",
        name: "a.pdf",
        url: "/objects/a",
        objectPath: "p/a",
        mimeType: "application/pdf",
        size: 10,
      };
    },
  };
  const draft: SignoffDraft = {
    localId: "request_123",
    projectId: "p",
    projectName: "Project",
    updatedAt: "2026-11-03",
    payload: payloadFixture(),
    files: [],
    frozen: false,
    attempted: false,
  };
  return {
    data,
    storage,
    api,
    draft,
    store: new SignoffStore(storage, api),
    counts: () => ({ creates, uploads, sends }),
  };
}
test("local save and restart keep original project/key; no network sends", async () => {
  const f = setup();
  await f.store.saveDraft(f.draft);
  const restored = await new SignoffStore(f.storage, f.api).list("p");
  assert.equal(restored[0].payload.request_key, "request_123");
  assert.equal((await f.store.list("other")).length, 0);
  assert.equal(f.counts().creates, 0);
  await assert.rejects(f.store.saveDraft({ ...f.draft, projectId: "other" }));
});
test("failed persistence prevents dispatch and leaves original draft intact", async () => {
  const f = setup();
  await f.store.saveDraft(f.draft);
  f.storage.setItem = async () => {
    throw new Error("disk full");
  };
  await assert.rejects(f.store.submit("request_123", true));
  assert.equal(f.counts().creates, 0);
  assert.equal((await f.store.get("request_123"))?.frozen, false);
});
test("double taps serialize to one create; immutable reviewed payload", async () => {
  const f = setup();
  await f.store.saveDraft(f.draft);
  await Promise.all([
    f.store.submit("request_123", true),
    f.store.submit("request_123", true),
  ]);
  assert.equal(f.counts().creates, 1);
  await assert.rejects(
    f.store.saveDraft({
      ...f.draft,
      payload: { ...f.draft.payload, title: "Changed" },
    }),
  );
});
test("timeout recovers by original key with no second POST", async () => {
  const f = setup();
  await f.store.saveDraft(f.draft);
  let posts = 0;
  f.api.create = async () => {
    posts++;
    throw failure(500);
  };
  f.api.lookup = async (_p, key) => {
    assert.equal(key, "request_123");
    return { ...signoffFixture(), delivery_status: "uncertain" };
  };
  const result = await f.store.submit("request_123", true);
  assert.equal(result.remote?.delivery_status, "uncertain");
  assert.equal(posts, 1);
});
test("restart after unknown result retries identical payload only after lookup404", async () => {
  const f = setup();
  await f.store.saveDraft(f.draft);
  const payloads: unknown[] = [];
  f.api.create = async (_p, body) => {
    payloads.push(body);
    throw failure(500);
  };
  await assert.rejects(f.store.submit("request_123", true));
  const restarted = new SignoffStore(f.storage, f.api);
  await assert.rejects(restarted.submit("request_123", true));
  assert.deepEqual(payloads[0], payloads[1]);
  await assert.rejects(restarted.submit("request_123", false));
});
test("409/410 cannot rotate identity or resubmit after recovery failure", async () => {
  for (const status of [409, 410]) {
    const f = setup();
    await f.store.saveDraft(f.draft);
    let posts = 0;
    f.api.create = async () => {
      posts++;
      throw failure(status);
    };
    await assert.rejects(f.store.submit("request_123", true));
    f.api.lookup = async () => {
      throw failure(status);
    };
    await assert.rejects(f.store.submit("request_123", true));
    assert.equal(posts, 1);
  }
});
test("successful attachment references retained across partial upload failure", async () => {
  const f = setup();
  f.draft.files = ["a", "b"].map((id) => ({
    id,
    name: `${id}.pdf`,
    uri: `file://${id}`,
    mimeType: "application/pdf",
    size: 10,
  }));
  await f.store.saveDraft(f.draft);
  const original = f.api.upload;
  let failed = false;
  f.api.upload = async (p, file) => {
    if (file.id === "b" && !failed) {
      failed = true;
      throw failure(503);
    }
    return original(p, file);
  };
  await assert.rejects(f.store.submit("request_123", false));
  assert.ok((await f.store.get("request_123"))?.files[0].uploaded);
  await f.store.submit("request_123", false);
  assert.equal(f.counts().uploads, 2);
  assert.equal(f.counts().creates, 1);
});
test("only pending unsent can explicitly send; resolved does not imply receipt", async () => {
  for (const delivery_status of ["sending", "sent", "uncertain"] as const) {
    const f = setup();
    await f.store.saveDraft(f.draft);
    await f.store.submit("request_123", false);
    f.api.detail = async () => ({ ...signoffFixture(), delivery_status });
    await f.store.sendSaved("request_123");
    assert.equal(f.counts().sends, 0);
  }
  const record = { ...signoffFixture(), status: "resolved" as const };
  assert.equal(canSendSignoff(record), false);
  assert.equal(signoffStatus(record), "Saved — not sent");
});
test("plain native text strips executable markup; acknowledgement never marks agreement", () => {
  assert.equal(
    signoffPlainText("<p>Hello<br>world</p><script>alert(1)</script>"),
    "Hello\nworld\n",
  );
  assert.equal(
    signoffStatus({
      ...signoffFixture(),
      acknowledgement_status: "acknowledged",
    }),
    "Receipt acknowledged",
  );
});

test("attachment limits are enforced before uploads or dispatch", async () => {
  for (const count of [1, 6]) {
    const f = setup();
    f.draft.files = Array.from({ length: count }, (_, i) => ({
      id: String(i),
      uri: "file://fake",
      name: "test.pdf",
      mimeType: "application/pdf",
      size: count === 1 ? 16 * 1024 * 1024 : 20,
    }));
    await f.store.saveDraft(f.draft);
    await assert.rejects(f.store.submit("request_123", true));
    assert.deepEqual(f.counts(), { creates: 0, uploads: 0, sends: 0 });
  }
});

test("frozen server authority survives uncertain dispatch and restart without re-attribution", async () => {
  const f = setup();
  let freezes = 0;
  f.api.freezeAuthority = async () => {
    freezes++;
    return "original-server-signed-author";
  };
  f.api.create = async (_project, _payload, authority) => {
    assert.equal(authority, "original-server-signed-author");
    throw failure(503);
  };
  await f.store.saveDraft(f.draft);
  await assert.rejects(f.store.submit("request_123", true));
  await assert.rejects(f.store.submit("request_123", true));
  assert.equal(
    (await f.store.get("request_123"))?.authority,
    "original-server-signed-author",
  );
  assert.equal(freezes, 1);
});

test("saved-only records require explicit send and are never resent after sent status", async () => {
  const f = setup();
  await f.store.saveDraft(f.draft);
  const saved = await f.store.submit("request_123", false);
  assert.equal(saved.remote?.delivery_status, "pending");
  assert.equal(f.counts().sends, 0);
  const sent = await f.store.sendSaved("request_123");
  assert.equal(sent.remote?.delivery_status, "sent");
  f.api.detail = async () => sent.remote!;
  await f.store.sendSaved("request_123");
  assert.equal(f.counts().sends, 1);
});
