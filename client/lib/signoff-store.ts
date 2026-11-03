import {
  MAX_SIGNOFF_FILE,
  signoffMime,
  signoffProjectId,
  canSendSignoff,
  signoffPayloadSchema,
  type SignoffPayload,
  type SignoffRecord,
  type SignoffAttachment,
} from "../../shared/signoffs";

export type LocalSignoffFile = {
  id: string;
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  uploaded?: SignoffAttachment;
};
export type SignoffDraft = {
  localId: string;
  projectId: string;
  projectName: string;
  updatedAt: string;
  payload: SignoffPayload;
  files: LocalSignoffFile[];
  frozen: boolean;
  attempted: boolean;
  authority?: string;
  remote?: SignoffRecord;
};
export type SignoffTransport = {
  freezeAuthority(projectId: string, key: string): Promise<string>;
  lookup(projectId: string, key: string): Promise<SignoffRecord>;
  create(
    projectId: string,
    payload: SignoffPayload,
    authority: string,
  ): Promise<SignoffRecord>;
  upload(projectId: string, file: LocalSignoffFile): Promise<SignoffAttachment>;
  detail(projectId: string, id: number): Promise<SignoffRecord>;
  send(projectId: string, id: number): Promise<SignoffRecord>;
};
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
};
const prefix = "ouvro_signoff_v1:";
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** No timers or reconnect listeners. All writes and sends require a UI action. */
export class SignoffStore {
  private locks = new Map<string, Promise<unknown>>();
  constructor(
    private storage: Storage,
    private api: SignoffTransport,
  ) {}
  private key(id: string) {
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(id))
      throw new Error("Invalid draft identity");
    return prefix + id;
  }
  private serial<T>(id: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(work);
    this.locks.set(id, next);
    void next
      .finally(() => {
        if (this.locks.get(id) === next) this.locks.delete(id);
      })
      .catch(() => {});
    return next;
  }
  async get(id: string): Promise<SignoffDraft | null> {
    const text = await this.storage.getItem(this.key(id));
    if (!text) return null;
    const draft = JSON.parse(text);
    if (
      draft.localId !== id ||
      draft.payload?.request_key !== id ||
      typeof draft.projectId !== "string" ||
      !Array.isArray(draft.files) ||
      typeof draft.frozen !== "boolean" ||
      typeof draft.attempted !== "boolean"
    )
      throw new Error(
        "Saved sign-off is unreadable. Nothing has been overwritten.",
      );
    return draft;
  }
  async list(projectId: string) {
    const keys = (await this.storage.getAllKeys()).filter((k) =>
      k.startsWith(prefix),
    );
    const drafts = await Promise.all(
      keys.map((k) => this.get(k.slice(prefix.length))),
    );
    return drafts
      .filter((d): d is SignoffDraft => !!d && d.projectId === projectId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  private async persist(draft: SignoffDraft) {
    draft.updatedAt = new Date().toISOString();
    await this.storage.setItem(this.key(draft.localId), JSON.stringify(draft));
    return clone(draft);
  }
  saveDraft(draft: SignoffDraft): Promise<SignoffDraft> {
    const snapshot = clone(draft);
    return this.serial(draft.localId, async () => {
      signoffProjectId.parse(snapshot.projectId);
      const existing = await this.get(snapshot.localId);
      if (existing?.frozen)
        throw new Error(
          "This instruction has been reviewed for submission and cannot be edited.",
        );
      if (existing && existing.projectId !== snapshot.projectId)
        throw new Error("Project cannot change.");
      if (
        snapshot.localId !== snapshot.payload.request_key ||
        snapshot.frozen ||
        snapshot.attempted
      )
        throw new Error("Invalid draft state");
      return this.persist(snapshot);
    });
  }
  /** Freezes reviewed content BEFORE uploading or attempting a submission. */
  submit(localId: string, sendNow: boolean): Promise<SignoffDraft> {
    return this.serial(localId, async () => {
      const draft = await this.get(localId);
      if (!draft) throw new Error("Draft not found");
      if (draft.remote) return draft;
      if (!draft.frozen) {
        if (
          draft.files.length > 5 ||
          draft.files.some(
            (file) =>
              !signoffMime.safeParse(file.mimeType).success ||
              !file.uri ||
              !file.name ||
              file.size <= 0 ||
              file.size > MAX_SIGNOFF_FILE,
          )
        )
          throw new Error(
            "Up to five PDF, JPEG, PNG or WebP files, at most 15 MiB each, are allowed.",
          );
        draft.payload.send_now = sendNow;
        signoffPayloadSchema.parse(draft.payload);
        draft.frozen = true;
        await this.persist(draft);
      } else if (draft.payload.send_now !== sendNow) {
        throw new Error(
          "Recover the original submission before changing the sending decision.",
        );
      }
      if (draft.attempted) {
        try {
          draft.remote = await this.api.lookup(
            draft.projectId,
            draft.payload.request_key,
          );
          return await this.persist(draft);
        } catch (error) {
          if ((error as { status?: number }).status !== 404) throw error;
        }
      }
      if (!draft.authority) {
        // Old attempted drafts cannot be silently attributed to today's account.
        if (draft.attempted)
          throw new Error(
            "This older submission has no frozen author. Check its outcome in ARCHIDOC before continuing.",
          );
        draft.authority = await this.api.freezeAuthority(
          draft.projectId,
          draft.payload.request_key,
        );
        await this.persist(draft);
      }
      for (const file of draft.files) {
        if (!file.uploaded) {
          file.uploaded = await this.api.upload(draft.projectId, file);
          // Retain each successful reference before the next upload.
          await this.persist(draft);
        }
      }
      draft.payload.attachments = draft.files.map((f) => f.uploaded!);
      signoffPayloadSchema.parse(draft.payload);
      draft.attempted = true;
      await this.persist(draft);
      try {
        draft.remote = await this.api.create(
          draft.projectId,
          clone(draft.payload),
          draft.authority,
        );
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (!status || status >= 500) {
          // Read only after ambiguous failure. Never dispatch a second POST here.
          try {
            draft.remote = await this.api.lookup(
              draft.projectId,
              draft.payload.request_key,
            );
          } catch {
            throw error;
          }
        } else throw error;
      }
      return this.persist(draft);
    });
  }
  reconcile(localId: string) {
    return this.serial(localId, async () => {
      const draft = await this.get(localId);
      if (!draft) throw new Error("Draft not found");
      if (!draft.attempted) return draft;
      draft.remote = await this.api.lookup(
        draft.projectId,
        draft.payload.request_key,
      );
      return this.persist(draft);
    });
  }
  sendSaved(localId: string) {
    return this.serial(localId, async () => {
      const draft = await this.get(localId);
      if (!draft?.remote) throw new Error("Reconcile this submission first.");
      draft.remote = await this.api.detail(draft.projectId, draft.remote.id);
      await this.persist(draft);
      if (!canSendSignoff(draft.remote)) return draft;
      try {
        draft.remote = await this.api.send(draft.projectId, draft.remote.id);
      } catch (error) {
        try {
          draft.remote = await this.api.detail(
            draft.projectId,
            draft.remote.id,
          );
        } catch {
          throw error;
        }
      }
      return this.persist(draft);
    });
  }
}
