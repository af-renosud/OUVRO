import type { MappedProject } from "./archidoc-types";
import { DurableQueueStore } from "./durable-queue-store";

type Entry = {
  localId: string;
  project: MappedProject | null;
  cachedAt: string;
};

export type ProjectDQEResult = {
  project: MappedProject | null;
  cachedAt: string;
  fromCache: boolean;
  persisted: boolean;
};

/** Read-only snapshots, independent keys and single-flight refresh per project. */
export class ProjectDQECache {
  private pending = new Map<string, Promise<ProjectDQEResult>>();
  private denied = new Set<string>();

  isDenied(id: string) {
    return this.denied.has(id);
  }

  async listSaved(): Promise<ProjectDQEResult[]> {
    const prefix = "ouvro_project_dqe_v1:";
    const keys = await DurableQueueStore.keys(prefix);
    const entries = await Promise.all(
      keys.map(async (key) => {
        try {
          return await this.read(decodeURIComponent(key.slice(prefix.length)));
        } catch {
          return undefined;
        }
      }),
    );
    return entries.filter(
      (entry): entry is ProjectDQEResult => !!entry?.project,
    );
  }

  private store(id: string) {
    return new DurableQueueStore<Entry>(
      `ouvro_project_dqe_v1:${encodeURIComponent(id)}`,
      "ouvro_project_dqe",
      "ProjectDQE",
    );
  }

  async read(id: string): Promise<ProjectDQEResult | undefined> {
    if (this.isDenied(id)) return undefined;
    const entries = await this.store(id).load();
    const entry = Array.isArray(entries)
      ? entries.find((item) => item?.localId === id)
      : undefined;
    if (
      !entry ||
      !Number.isFinite(Date.parse(entry.cachedAt)) ||
      (entry.project !== null &&
        (entry.project?.id !== id || !Array.isArray(entry.project.items)))
    )
      return undefined;
    return { ...entry, fromCache: true, persisted: true };
  }

  refresh(
    id: string,
    fetcher: () => Promise<MappedProject | null>,
  ): Promise<ProjectDQEResult> {
    const active = this.pending.get(id);
    if (active) return active;
    const request = (async () => {
      let project: MappedProject | null;
      try {
        project = await fetcher();
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403) {
          this.denied.add(id);
          // Preserve the access error even if deletion fails so the screen
          // never renders its in-memory snapshot after confirmed denial.
          await this.store(id)
            .save([])
            .catch(() => {});
        }
        throw error;
      }
      if (project && (project.id !== id || !Array.isArray(project.items))) {
        throw new Error("Invalid project DQE response");
      }
      this.denied.delete(id);
      const entry = {
        localId: id,
        project,
        cachedAt: new Date().toISOString(),
      };
      let persisted = true;
      try {
        // Empty projects and confirmed missing projects replace previous data.
        await this.store(id).save([entry], { strict: true });
      } catch {
        persisted = false;
      }
      return { ...entry, fromCache: false, persisted };
    })().finally(() => this.pending.delete(id));
    this.pending.set(id, request);
    return request;
  }
}

export const projectDQECache = new ProjectDQECache();
