import type { ArchidocFileResponse, ProjectFile } from "./archidoc-types";
import { mapArchiveFile } from "./plan-categories";

export type DocumentSection = {
  project_id: string;
  id: string;
  code: string;
  label: string;
  subsections: {
    id: string;
    code: string;
    label: string;
    file_ids: string[];
  }[];
};

export type DocumentSnapshot = {
  files: ProjectFile[];
  categories: [];
  documentSections?: DocumentSection[];
};

type DocumentFileResponse = Omit<
  ArchidocFileResponse,
  "object_name" | "content_type" | "size"
> & {
  object_name: string | null;
  content_type: string | null;
  size: number | null;
  document_source?: "general" | "loi_mop" | null;
  document_locations?: { section_code: string; subsection_code: string }[];
};

export function parseDocumentSnapshot(
  response:
    | { files?: DocumentFileResponse[]; document_sections?: DocumentSection[] }
    | DocumentFileResponse[],
  projectId: string,
): DocumentSnapshot {
  const files = Array.isArray(response) ? response : response.files;
  if (!Array.isArray(files)) throw new Error("Réponse de documents invalide");
  return {
    files: files
      .filter((file) => !file.project_id || file.project_id === projectId)
      .map((file) => ({
        ...mapArchiveFile({
          ...file,
          project_id: projectId,
          object_name: file.object_name ?? "",
          content_type: file.content_type ?? "",
          size: file.size ?? 0,
        }),
        objectName: file.object_name ?? "",
        contentType: file.content_type ?? "",
        size: file.size ?? 0,
      })),
    categories: [],
    documentSections:
      !Array.isArray(response) && Array.isArray(response.document_sections)
        ? response.document_sections.filter(
            (section) => section.project_id === projectId,
          )
        : undefined,
  };
}

/** Allow safe web links and inline documents, never executable URL schemes. */
export function documentViewerMetadata(
  file: ProjectFile,
  detail: {
    freshUrl: string;
    contentType: string | null;
    originalName: string;
  },
) {
  const url = detail.freshUrl;
  if (
    !/^https?:\/\/[^\s]+$/i.test(url) &&
    !/^data:(application\/pdf|image\/(?:png|jpeg|gif|webp));base64,/i.test(url)
  ) {
    throw new Error("Lien de document indisponible");
  }
  const inlineType = /^data:([^;,]+)/i.exec(url)?.[1];
  const name = detail.originalName || file.originalName;
  const extensionType = /\.pdf$/i.test(name)
    ? "application/pdf"
    : /\.(png|jpe?g|gif|webp)$/i.test(name)
      ? `image/${/\.png$/i.test(name) ? "png" : /\.gif$/i.test(name) ? "gif" : /\.webp$/i.test(name) ? "webp" : "jpeg"}`
      : "";
  return {
    ...file,
    originalName: name,
    contentType:
      detail.contentType || file.contentType || inlineType || extensionType,
  };
}

export function groupDocuments(
  snapshot: Pick<DocumentSnapshot, "files" | "documentSections">,
  projectId: string,
) {
  const files = new Map(
    snapshot.files
      .filter((f) => f.projectId === projectId)
      .map((f) => [f.objectId, f]),
  );
  return (snapshot.documentSections ?? [])
    .filter((section) => section.project_id === projectId)
    .flatMap((section) =>
      section.subsections.map((subsection) => ({
        key: JSON.stringify([
          projectId,
          section.id,
          section.code,
          subsection.id,
          subsection.code,
        ]),
        sectionTitle: section.label,
        title: subsection.label,
        data: [...new Set(subsection.file_ids)].flatMap((id) => {
          const file = files.get(id);
          return file ? [file] : [];
        }),
      })),
    )
    .filter((group) => group.data.length > 0);
}

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};
type CachedSnapshot = DocumentSnapshot & {
  fromCache: boolean;
  persisted: boolean;
};

export class DocumentSnapshotCache {
  private pending = new Map<string, Promise<CachedSnapshot>>();
  private denied = new Set<string>();
  constructor(private storage: Storage) {}

  load(
    projectId: string,
    fetcher: () => Promise<DocumentSnapshot>,
  ): Promise<CachedSnapshot> {
    const active = this.pending.get(projectId);
    if (active) return active;
    const key = `ouvro_documents_v1:${encodeURIComponent(projectId)}`;
    const request = (async () => {
      let snapshot: DocumentSnapshot;
      try {
        snapshot = await fetcher();
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 401 || status === 403 || status === 404) {
          this.denied.add(projectId);
          await this.storage.removeItem(key).catch(() => {});
          throw error;
        }
        if (!this.denied.has(projectId) && (!status || status >= 500)) {
          try {
            const saved = JSON.parse(
              (await this.storage.getItem(key)) || "null",
            );
            if (
              saved?.projectId === projectId &&
              Array.isArray(saved.files) &&
              saved.files.every(
                (file: ProjectFile) => file.projectId === projectId,
              ) &&
              (saved.documentSections === undefined ||
                (Array.isArray(saved.documentSections) &&
                  saved.documentSections.every(
                    (section: DocumentSection) =>
                      section.project_id === projectId &&
                      Array.isArray(section.subsections) &&
                      section.subsections.every((subsection) =>
                        Array.isArray(subsection.file_ids),
                      ),
                  )))
            ) {
              return {
                files: saved.files,
                categories: [] as [],
                documentSections: saved.documentSections,
                fromCache: true,
                persisted: true,
              };
            }
          } catch {
            // Invalid persisted data must not disguise a failed request.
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
