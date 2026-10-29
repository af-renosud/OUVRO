import type {
  ArchidocFileResponse,
  FileCategory,
  PlanCategory,
  ProjectFile,
} from "./archidoc-types";

export type PlanSnapshot = {
  files: ProjectFile[];
  categories: PlanCategory[];
};

export function mapArchiveFile(f: ArchidocFileResponse): ProjectFile {
  return {
    objectId: f.object_id,
    objectName: f.object_name,
    originalName: f.original_name,
    contentType: f.content_type,
    size: f.size,
    projectId: f.project_id,
    category: f.category as FileCategory,
    createdAt: f.uploaded_at,
    planCategoryId: f.plan_category_id,
    planCategoryLabel: f.plan_category_label,
    planCategoryOrder: f.plan_category_order,
    planCategoryActive: f.plan_category_active,
  };
}

export function parsePlanSnapshot(
  response:
    | { files?: ArchidocFileResponse[]; plan_categories?: PlanCategory[] }
    | ArchidocFileResponse[],
  projectId: string,
): PlanSnapshot {
  const files = Array.isArray(response) ? response : response.files;
  if (!Array.isArray(files)) throw new Error("Réponse de plans invalide");
  return {
    files: files
      .filter((file) => !file.project_id || file.project_id === projectId)
      .map((file) => mapArchiveFile({ ...file, project_id: projectId })),
    categories:
      !Array.isArray(response) && Array.isArray(response.plan_categories)
        ? response.plan_categories.filter(
            (category) => category.project_id === projectId,
          )
        : [],
  };
}

export function groupPlans(snapshot: PlanSnapshot, projectId: string) {
  const catalog = new Map(
    snapshot.categories
      .filter((c) => c.project_id === projectId)
      .map((c) => [c.id, c]),
  );
  const groups = new Map<
    string | null,
    {
      key: string;
      title: string;
      order: number;
      known: boolean;
      data: ProjectFile[];
    }
  >();
  for (const file of snapshot.files) {
    if (file.projectId !== projectId) continue;
    const id = file.planCategoryId || null;
    const category = id ? catalog.get(id) : undefined;
    let group = groups.get(id);
    if (!group) {
      const order = file.planCategoryOrder ?? category?.order;
      group = {
        key: JSON.stringify([projectId, id]),
        title: id
          ? file.planCategoryLabel || category?.label || "Catégorie inconnue"
          : "Non classé",
        order:
          typeof order === "number" && Number.isFinite(order)
            ? order
            : Infinity,
        known:
          !!id &&
          file.planCategoryActive !== false &&
          (category ? category.active : file.planCategoryActive === true),
        data: [],
      };
      groups.set(id, group);
    }
    group.data.push(file);
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.known) - Number(a.known) ||
      (a.known && b.known ? a.order - b.order : 0) ||
      a.title.localeCompare(b.title, "fr") ||
      a.key.localeCompare(b.key),
  );
}

type SnapshotStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

/** Single-flight reads keep concurrent refreshes from overwriting newer metadata. */
export class PlanSnapshotCache {
  private pending = new Map<
    string,
    Promise<PlanSnapshot & { fromCache: boolean; persisted: boolean }>
  >();
  private denied = new Set<string>();

  constructor(private storage: SnapshotStorage) {}

  load(projectId: string, fetcher: () => Promise<PlanSnapshot>) {
    const active = this.pending.get(projectId);
    if (active) return active;
    const key = `ouvro_plans_v1:${encodeURIComponent(projectId)}`;
    const request = (async () => {
      let snapshot: PlanSnapshot;
      try {
        snapshot = await fetcher();
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 401 || status === 403 || status === 404) {
          this.denied.add(projectId);
          await this.storage.removeItem(key).catch(() => {});
          throw error;
        }
        // Only transport failures and server outages can use an offline snapshot.
        if (!this.denied.has(projectId) && (!status || status >= 500)) {
          try {
            const saved = JSON.parse(
              (await this.storage.getItem(key)) || "null",
            );
            if (
              saved?.projectId === projectId &&
              Array.isArray(saved.files) &&
              Array.isArray(saved.categories) &&
              saved.files.every(
                (file: ProjectFile) => file.projectId === projectId,
              )
            )
              return {
                files: saved.files as ProjectFile[],
                categories: saved.categories as PlanCategory[],
                fromCache: true,
                persisted: true,
              };
          } catch {
            // A corrupt/unreadable cache must not turn a failed request into success.
          }
        }
        throw error;
      }
      this.denied.delete(projectId);
      let persisted = true;
      try {
        await this.storage.setItem(
          key,
          JSON.stringify({ projectId, ...snapshot }),
        );
      } catch {
        persisted = false;
      }
      return { ...snapshot, fromCache: false, persisted };
    })().finally(() => this.pending.delete(projectId));
    this.pending.set(projectId, request);
    return request;
  }
}
