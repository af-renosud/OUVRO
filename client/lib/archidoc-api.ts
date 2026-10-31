import type { FeatherIconName } from "@/lib/types";
import { Platform } from "react-native";
import { withRequestTimeout } from "./request-timeout";
import { parseProjectRooms } from "../../shared/project-rooms";
import { projectDQECache } from "./project-dqe-cache";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DocumentSnapshotCache,
  parseDocumentSnapshot,
} from "./document-sections";
import {
  mapArchiveFile,
  parsePlanSnapshot,
  PlanSnapshotCache,
} from "./plan-categories";

import {
  FILE_CATEGORIES as FILE_CATEGORIES_DATA,
  type RawExternalLinks,
  type RawProject,
  type RawDQEItem,
  type DQEAttachment,
  type MappedProject,
  type DQEItem,
  type RawContractor,
  type ContractorListResponse,
  type Contractor,
  type FileCategory,
  type ProjectFile,
  type FileDownloadResponse,
  type UploadUrlResponse,
  type ArchidocFileResponse,
  type DQECaptureSubmitParams,
  type DQECaptureSubmitResult,
  type SnagSubmitParams,
  type SnagSubmitResponse,
  type RawSiteReminder,
  type RawSiteReminderAttachment,
  type SiteReminderListResponse,
  type SiteReminder,
  type SiteReminderAttachment,
  type ProjectRoom,
} from "./archidoc-types";

export type {
  RawExternalLinks,
  RawProject,
  RawDQEItem,
  DQEAttachment,
  ArchidocProject,
  MappedProject,
  DQEItem,
  ProjectLink,
  RawContractor,
  ContractorListResponse,
  Contractor,
  FileCategory,
  ProjectFile,
  FileDownloadResponse,
  UploadUrlResponse,
  AnnotationType,
  Annotation,
  AnnotatedFile,
  ArchidocFileResponse,
  DQEQualityTier,
  DQESyncState,
  PendingDQECapture,
  DQECaptureSubmitParams,
  DQECaptureSubmitResult,
  SnagType,
  SnagSeverity,
  SnagSyncState,
  SnagMediaItem,
  SnagSubmitParams,
  SnagSubmitResponse,
  PendingSnagMedia,
  PendingSnagCapture,
  RawSiteReminder,
  RawSiteReminderAttachment,
  SiteReminderListResponse,
  SiteReminder,
  SiteReminderAttachment,
  ReminderToggleSyncState,
  PendingReminderToggle,
  CachedReminderList,
  ProjectRoom,
  ProjectRoomListResponse,
  RoomSelection,
} from "./archidoc-types";

export { FILE_CATEGORIES, ANNOTATION_COLORS } from "./archidoc-types";

// Store builds compile without Replit's environment; default to ARCHIDOC's
// canonical public origin.
const ARCHIDOC_API_URL =
  process.env.EXPO_PUBLIC_ARCHIDOC_API_URL || "https://archiouvro.com";

if (__DEV__)
  console.log("[ARCHIDOC] API URL configured:", ARCHIDOC_API_URL || "NOT SET");

async function requireWebProjectBoundary(): Promise<void> {
  if (Platform.OS !== "web" || process.env.NODE_ENV !== "production") return;
  const { getApiUrl } = await import("./query-client");
  const response = await fetch(new URL("/api/health", getApiUrl()).toString(), {
    credentials: "include",
    cache: "no-store",
  });
  // Only a definitive response from our BFF can authorize a direct upstream
  // read. An absent signal or failed health check cannot bypass the pilot.
  if (
    !response.ok ||
    response.headers.get("X-Ouvro-Pilot-Boundary") !== "false"
  )
    throw new Error("Direct ARCHIDOC project access is unavailable.");
}

async function archidocApiFetch(
  path: string,
  options: RequestInit & { allowNotFound?: boolean } = {},
): Promise<Response> {
  if (!ARCHIDOC_API_URL) {
    throw new Error(
      "ARCHIDOC API URL is not configured. Please set EXPO_PUBLIC_ARCHIDOC_API_URL.",
    );
  }

  const { allowNotFound, ...fetchOptions } = options;

  const response = await fetch(`${ARCHIDOC_API_URL}${path}`, {
    credentials: "include",
    ...fetchOptions,
  });

  if (!response.ok) {
    if (allowNotFound && response.status === 404) return response;
    if (response.status === 401 || response.status === 403)
      throw Object.assign(
        new Error(
          response.status === 401
            ? "Session expired. Please re-authenticate."
            : "No access to this project.",
        ),
        { status: response.status },
      );
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(
      `ARCHIDOC request failed (${response.status}): ${errorText}`,
    );
  }

  return response;
}

function mapDQEItem(raw: RawDQEItem): DQEItem {
  const rawAttachments = raw.attachments || [];
  const projectAttachments = raw.projectAttachments || [];

  const allAttachments: DQEAttachment[] = [
    ...rawAttachments.map((att) => ({
      id: att.id,
      fileName: att.fileName || att.file_name || att.name || "",
      fileUrl: att.fileUrl || att.file_url || att.url || "",
    })),
    ...projectAttachments.map((att) => ({
      id: att.id,
      fileName: att.name || "",
      fileUrl: att.url || "",
    })),
  ].filter((att) => att.id && (att.fileName || att.fileUrl));

  const lotCode =
    raw.lotCode || raw.lotNumber || raw.lot_code || raw.lot_number || "";

  return {
    id: raw.id,
    description: raw.description || raw.title || raw.designation || "",
    lotCode,
    unit: raw.unit,
    quantity: raw.quantity,
    zone: raw.zone || raw.category,
    stageCode: raw.stageCode || raw.stage_code,
    tags: raw.tags,
    notes: raw.notes || raw.internalNotes?.map((n) => n.text).join("\n"),
    assignedContractorId:
      raw.assignedContractorId ||
      raw.assigned_contractor_id ||
      raw.contractorId ||
      raw.contractor_id ||
      null,
    attachments: allAttachments,
  };
}

function resolveExternalLinks(source: RawProject): {
  photosUrl?: string;
  model3dUrl?: string;
  tour3dUrl?: string;
  googleDriveUrl?: string;
} {
  const linksObj = !Array.isArray(source.links) ? source.links : undefined;
  const ext: RawExternalLinks =
    source.externalLinks ?? source.external_links ?? linksObj ?? {};

  return {
    photosUrl:
      source.photosUrl ||
      source.photos_url ||
      source.photoUrl ||
      source.photo_url ||
      ext.photosUrl ||
      ext.photos_url ||
      ext.photos ||
      ext.photo,

    model3dUrl:
      source.model3dUrl ||
      source.model_3d_url ||
      source.modelUrl ||
      source.model_url ||
      source["3dModelUrl"] ||
      source["3d_model_url"] ||
      ext.model3dUrl ||
      ext.model_3d_url ||
      ext.model3d ||
      ext["3dModel"],

    tour3dUrl:
      source.tour3dUrl ||
      source.tour_3d_url ||
      source.tourUrl ||
      source.tour_url ||
      source.virtualTourUrl ||
      source.virtual_tour_url ||
      ext.tour3dUrl ||
      ext.tour_3d_url ||
      ext.tour3d ||
      ext.virtualTour,

    googleDriveUrl:
      source.googleDriveUrl ||
      source.google_drive_url ||
      source.driveUrl ||
      source.drive_url ||
      source.gdriveUrl ||
      source.gdrive_url ||
      ext.googleDriveUrl ||
      ext.google_drive_url ||
      ext.googleDrive ||
      ext.drive,
  };
}

function mapRawProject(raw: RawProject): MappedProject {
  const links = resolveExternalLinks(raw);

  return {
    id: raw.project_id || raw.id || "",
    name: raw.project_name || raw.projectName || "",
    location: raw.address || "",
    status: raw.status || "",
    clientName: raw.client_name || raw.clientName || "",
    items: (raw.items ?? []).map((item) => mapDQEItem(item)),
    links: Array.isArray(raw.links) ? raw.links : undefined,
    lotContractors: raw.lot_contractors || raw.lotContractors,
    ...links,
  };
}

export function getFileIcon(contentType: string): FeatherIconName {
  if (contentType.includes("pdf")) return "file-text";
  if (contentType.includes("image")) return "image";
  if (contentType.includes("word") || contentType.includes("document"))
    return "file-text";
  if (contentType.includes("excel") || contentType.includes("spreadsheet"))
    return "grid";
  return "file";
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getCategoryLabel(category: FileCategory): string {
  const found = FILE_CATEGORIES_DATA.find((c) => c.key === category);
  return found ? found.label : category;
}

function mapRawContractor(raw: RawContractor): Contractor {
  return {
    id: raw.id,
    name: raw.name,
    address1: raw.address1,
    town: raw.town,
    postcode: raw.postcode,
    siret: raw.siret,
    contactName: raw.contact_name ?? raw.contactName,
    contactEmail: raw.contact_email ?? raw.contactEmail,
    contactMobile: raw.contact_mobile ?? raw.contactMobile,
  };
}

/**
 * Reads the global contractor list through the BFF proxy — ARCHIDOC's
 * contractors endpoint is key-authenticated server-side (OUVRO_API_KEY), so
 * the client must never call ARCHIDOC directly for it. Throws on failure so
 * callers can surface an explicit error state (no silent empty list).
 */
export async function fetchContractors(): Promise<Contractor[]> {
  const { getApiUrl } = await import("./query-client");
  const url = new URL("/api/contractors", getApiUrl()).toString();
  const response = await fetch(url, { method: "GET", credentials: "include" });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      body.error || `Failed to load contractors (${response.status})`,
    );
  }
  const data = (await response.json()) as ContractorListResponse;
  return (data.contractors ?? []).map(mapRawContractor);
}

export class ProjectRoomsApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ProjectRoomsApiError";
  }
}

export async function fetchProjectRooms(
  projectId: string,
): Promise<ProjectRoom[]> {
  const { getApiUrl } = await import("./query-client");
  const { nativeRoomHeaders, safeFetch } = await import("./archidoc-auth");
  const url = new URL("/api/project-rooms", getApiUrl());
  url.searchParams.set("projectId", projectId);
  const response = await safeFetch(url.toString(), {
    method: "GET",
    credentials: "include",
    headers: await nativeRoomHeaders(projectId),
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    throw new ProjectRoomsApiError(
      ("error" in body && body.error) ||
        `Impossible de charger les pièces (${response.status})`,
      response.status,
      body.error || body.code,
    );
  }
  return parseProjectRooms(body, projectId);
}

/**
 * Background room list through the integration key (no user sign-in).
 * Returns undefined when ARCHIDOC does not allow key-only room reads yet, or
 * when the server predates this route, so callers can fall back to sign-in.
 */
export async function fetchProjectRoomsWithKey(
  projectId: string,
): Promise<ProjectRoom[] | undefined> {
  const { getApiUrl } = await import("./query-client");
  const url = new URL("/api/project-rooms/key", getApiUrl());
  url.searchParams.set("projectId", projectId);
  const response = await fetch(url.toString(), {
    method: "GET",
    credentials: "omit",
    signal: AbortSignal.timeout(20000),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (
    (response.status === 503 && body.error === "ROOM_KEY_ACCESS_NOT_ENABLED") ||
    (response.status === 404 && !body.error)
  )
    return undefined;
  if (!response.ok)
    throw new ProjectRoomsApiError(
      `Impossible de charger les pièces (${response.status})`,
      response.status,
      body.error,
    );
  return parseProjectRooms(body, projectId);
}

export type DevCaptureReport = {
  destination: string;
  readback: "pending";
  captures: {
    localId: string;
    type: "reserve" | "defaut";
    location: string;
    capturedAt: string;
    httpStatus: number | null;
    archidocSnagId: string | null;
    phase: "pending" | "uncertain" | "failed" | "success";
    error: string | null;
    replay: "not_requested" | "uncertain" | "failed" | "verified";
    replayHttpStatus: number | null;
  }[];
};

/** Dedicated dev fixture, never the ordinary snag submission or offline queue. */
export async function devCaptureRequest(
  projectId: string,
  action: "status" | "submit" | "retry" | "replay",
  type?: "reserve" | "defaut",
): Promise<DevCaptureReport> {
  const { getApiUrl } = await import("./query-client");
  const { nativeRoomHeaders, safeFetch } = await import("./archidoc-auth");
  const path =
    action === "status"
      ? "/api/dev-captures"
      : `/api/dev-captures/${type}/${action}`;
  const response = await safeFetch(new URL(path, getApiUrl()).toString(), {
    method: action === "status" ? "GET" : "POST",
    headers: {
      ...(await nativeRoomHeaders(projectId)),
      ...(action === "status" ? {} : { "Content-Type": "application/json" }),
    },
    credentials: "omit",
    ...(action === "status" ? {} : { body: "{}" }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ProjectRoomsApiError(
      "Dev capture request rejected",
      response.status,
      data?.error,
    );
  if (!data || !Array.isArray(data.captures) || data.readback !== "pending")
    throw new ProjectRoomsApiError(
      "Invalid dev capture report",
      502,
      "INVALID_REPORT",
    );
  return data as DevCaptureReport;
}

export async function fetchArchidocProjects(): Promise<MappedProject[]> {
  await requireWebProjectBoundary();
  const data = await withRequestTimeout(async (signal) => {
    const response = await archidocApiFetch("/api/ouvro/projects", { signal });
    return await response.json();
  });

  if (__DEV__) {
    console.log(
      "[ARCHIDOC] Raw projects response:",
      JSON.stringify(data).substring(0, 500),
    );
  }

  const projects = data.projects;

  if (!Array.isArray(projects)) {
    console.warn(
      "[ARCHIDOC] Unexpected response format - expected { projects: [...] }, got:",
      typeof data,
    );
    throw new Error(
      "ARCHIDOC returned an invalid project list. Please try again.",
    );
  }

  return projects.map(mapRawProject);
}

export async function fetchProjectById(
  projectId: string,
): Promise<MappedProject | null> {
  return (await refreshProjectDQE(projectId)).project;
}

export async function refreshProjectDQE(projectId: string) {
  // Keep the production web access gate outside the cache.
  await requireWebProjectBoundary();
  return projectDQECache.refresh(projectId, () =>
    withRequestTimeout(async (signal) => {
      const response = await archidocApiFetch(
        `/api/ouvro/projects/${encodeURIComponent(projectId)}`,
        {
          allowNotFound: true,
          signal,
        },
      );

      if (response.status === 404) return null;

      const rawData = await response.json();

      if (__DEV__)
        console.log(
          "[ARCHIDOC] Project",
          projectId,
          "keys:",
          Object.keys(rawData).join(", "),
        );

      if (
        !rawData ||
        (rawData.project_id || rawData.id) !== projectId ||
        (rawData.items !== undefined && !Array.isArray(rawData.items))
      ) {
        throw new Error("ARCHIDOC returned an invalid project.");
      }
      return mapRawProject(rawData);
    }),
  );
}

/**
 * Project file reads go through the local BFF (`/api/project-files`), which
 * authenticates upstream with the server-side OUVRO_API_KEY. Calling ARCHIDOC
 * directly from the phone returns 401 (no session cookie on the device).
 */
async function bffFilesFetch(
  path: string,
  signal?: AbortSignal,
): Promise<Response> {
  const { getApiUrl } = await import("./query-client");
  const response = await fetch(new URL(path, getApiUrl()).toString(), {
    signal,
  });
  if (!response.ok) {
    let message = "";
    try {
      const body = (await response.json()) as { error?: string };
      message = body.error || "";
    } catch {
      message = await response.text().catch(() => "");
    }
    throw Object.assign(
      new Error(
        message || `Impossible de charger les fichiers (${response.status})`,
      ),
      { status: response.status },
    );
  }
  return response;
}

export async function fetchProjectFiles(
  projectId: string,
  category?: FileCategory,
): Promise<ProjectFile[]> {
  let path = `/api/project-files?projectId=${encodeURIComponent(projectId)}`;
  if (category) {
    path += `&category=${encodeURIComponent(category)}`;
  }

  const response = await bffFilesFetch(path);
  const data = await response.json();
  const files: ArchidocFileResponse[] = data.files || data || [];

  return files.map(mapArchiveFile);
}

const planSnapshotCache = new PlanSnapshotCache(AsyncStorage);
const documentSnapshotCache = new DocumentSnapshotCache(AsyncStorage);

export async function fetchProjectDocuments(projectId: string) {
  const fetcher = () =>
    withRequestTimeout(async (signal) => {
      const response = await bffFilesFetch(
        `/api/project-files?projectId=${encodeURIComponent(projectId)}&category=general`,
        signal,
      );
      return parseDocumentSnapshot(await response.json(), projectId);
    });
  if (Platform.OS === "web") {
    return { ...(await fetcher()), fromCache: false, persisted: true };
  }
  return documentSnapshotCache.load(projectId, fetcher);
}

export async function fetchProjectPlans(projectId: string) {
  const fetcher = () =>
    withRequestTimeout(async (signal) => {
      const response = await bffFilesFetch(
        `/api/project-files?projectId=${encodeURIComponent(projectId)}&category=plans`,
        signal,
      );
      return parsePlanSnapshot(await response.json(), projectId);
    });
  // Persistent offline project data is native-only, matching the DQE boundary.
  if (Platform.OS === "web") {
    return { ...(await fetcher()), fromCache: false, persisted: true };
  }
  return planSnapshotCache.load(projectId, fetcher);
}

/**
 * Archive categories that hold "fiches techniques": files uploaded onto DQE
 * items and standalone fixture spec sheets. ARCHIDOC's project detail
 * endpoint stopped returning per-item attachments (verified 2026-08-16), so
 * fiches are read from the file archive instead.
 */
export const FICHE_CATEGORIES: FileCategory[] = ["dqe-items", "fixture-spec"];

export async function fetchFicheFiles(
  projectId: string,
): Promise<ProjectFile[]> {
  const lists = await Promise.all(
    FICHE_CATEGORIES.map((category) => fetchProjectFiles(projectId, category)),
  );
  return lists
    .flat()
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

export async function getFileDownloadUrl(
  objectId: string,
): Promise<FileDownloadResponse> {
  const response = await bffFilesFetch(
    `/api/project-files/${encodeURIComponent(objectId)}/download-url`,
  );
  return response.json();
}

/** Opt-in preparation for coordinated cutover; existing callers remain unchanged. */
export type NormalUploadAuthorization = {
  projectId: string;
  headers: { Authorization?: string; "X-CSRF-Token"?: string };
};

export async function requestUploadUrl(
  fileName: string,
  contentType: string,
  size: number,
  write?: NormalUploadAuthorization,
): Promise<UploadUrlResponse> {
  if (write && !write.projectId.trim()) throw new Error("Project is required");
  const { getApiUrl } = await import("./query-client");
  const baseUrl = getApiUrl();
  const response = await fetch(
    new URL("/api/uploads/request-url", baseUrl).toString(),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(write?.headers.Authorization
          ? { Authorization: write.headers.Authorization }
          : {}),
        ...(write?.headers["X-CSRF-Token"]
          ? { "X-CSRF-Token": write.headers["X-CSRF-Token"] }
          : {}),
      },
      body: JSON.stringify({
        name: fileName,
        contentType,
        size,
        ...(write ? { projectId: write.projectId } : {}),
      }),
      credentials: write?.headers.Authorization ? "omit" : "include",
    },
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    if (response.status === 401)
      throw new Error("Session expired. Please re-authenticate.");
    throw new Error(
      `Upload URL request failed (${response.status}): ${errorText}`,
    );
  }

  return response.json() as Promise<UploadUrlResponse>;
}

export async function uploadFileToSignedUrl(
  uploadUrl: string,
  fileBlob: Blob,
  contentType: string,
): Promise<void> {
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: fileBlob,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(`Failed to upload file: ${response.status} - ${errorText}`);
  }
}

export async function archiveUploadedFile(params: {
  objectId: string;
  bucketName: string;
  objectName: string;
  originalName: string;
  contentType: string;
  size: number;
  projectId: string;
  category: FileCategory;
}): Promise<void> {
  await archidocApiFetch("/api/archive/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
}

export function getUniqueLotCodes(items: DQEItem[]): string[] {
  const codes = new Set(items.map((item) => item.lotCode));
  return Array.from(codes).sort();
}

export function filterItemsByLot(items: DQEItem[], lotCode: string): DQEItem[] {
  return items.filter((item) => item.lotCode === lotCode);
}

export class DQESubmitError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
  ) {
    super(message);
    this.name = "DQESubmitError";
  }

  get isPermanent(): boolean {
    return this.httpStatus >= 400 && this.httpStatus < 500;
  }
}

export async function submitDQECapture(
  apiBaseUrl: string,
  params: DQECaptureSubmitParams,
): Promise<DQECaptureSubmitResult> {
  const url = new URL("/api/dqe/submit", apiBaseUrl).href;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as {
    error?: string;
  } & DQECaptureSubmitResult;
  if (!response.ok) {
    throw new DQESubmitError(
      data.error || `DQE submit failed with status ${response.status}`,
      response.status,
    );
  }
  return data;
}

export class SnagSubmitError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "SnagSubmitError";
  }

  get isPermanent(): boolean {
    if (this.httpStatus === 503) return false;
    return this.httpStatus >= 400 && this.httpStatus < 500;
  }

  get isFeatureDisabled(): boolean {
    return this.httpStatus === 503 || this.code === "FEATURE_DISABLED";
  }
}

export async function submitSnagCapture(
  apiBaseUrl: string,
  params: SnagSubmitParams,
  extraHeaders?: Record<string, string>,
): Promise<SnagSubmitResponse> {
  const url = new URL("/api/snags/submit", apiBaseUrl).href;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(extraHeaders ?? {}),
  };
  const response = await fetch(url, {
    method: "POST",
    headers,
    credentials: extraHeaders?.Authorization ? "omit" : "include",
    body: JSON.stringify(params),
  });
  const data = (await response.json().catch(() => ({}))) as SnagSubmitResponse;
  if (!response.ok) {
    throw new SnagSubmitError(
      data.error || `Snag submit failed with status ${response.status}`,
      response.status,
      data.code,
    );
  }
  return data;
}

// ── Site Reminders (Points à vérifier) ───────────────────────────────────────

export class SiteReminderApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
  ) {
    super(message);
    this.name = "SiteReminderApiError";
  }

  /** 4xx (except 408/429) are permanent — do not retry an offline toggle. */
  get isPermanent(): boolean {
    if (this.httpStatus === 408 || this.httpStatus === 429) return false;
    return this.httpStatus >= 400 && this.httpStatus < 500;
  }
}

function mapSiteReminderAttachment(
  raw: RawSiteReminderAttachment,
): SiteReminderAttachment | null {
  const objectPath = raw.object_path ?? raw.objectPath;
  if (!objectPath) return null;
  return {
    objectPath,
    fileName:
      raw.file_name ??
      raw.fileName ??
      objectPath.split("/").pop() ??
      objectPath,
    contentType:
      raw.content_type ?? raw.contentType ?? "application/octet-stream",
    url: raw.url,
  };
}

export function mapSiteReminder(raw: RawSiteReminder): SiteReminder {
  const attachments = (raw.attachments ?? [])
    .map(mapSiteReminderAttachment)
    .filter((a): a is SiteReminderAttachment => a !== null);
  return {
    id: raw.id,
    projectId: raw.project_id ?? raw.projectId ?? "",
    bodyHtml: raw.body_html ?? raw.bodyHtml ?? "",
    bodyText: raw.body_text ?? raw.bodyText ?? "",
    isDone: raw.is_done ?? raw.isDone ?? false,
    sortOrder: raw.sort_order ?? raw.sortOrder ?? 0,
    attachments,
    createdAt: raw.created_at ?? raw.createdAt ?? "",
    updatedAt: raw.updated_at ?? raw.updatedAt ?? "",
  };
}

/**
 * Reads a project's site reminders through the BFF proxy (the OUVRO_API_KEY
 * Bearer auth lives server-side, so we never call ARCHIDOC directly).
 */
export async function fetchSiteReminders(
  projectId: string,
): Promise<SiteReminder[]> {
  const { getApiUrl } = await import("./query-client");
  const url = new URL(
    `/api/site-reminders/${encodeURIComponent(projectId)}`,
    getApiUrl(),
  ).toString();
  let response: Response;
  try {
    response = await fetch(url, { method: "GET", credentials: "include" });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Network request failed";
    throw new SiteReminderApiError(message, 0);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new SiteReminderApiError(
      body.error || `Failed to load site reminders (${response.status})`,
      response.status,
    );
  }
  const data = (await response.json()) as SiteReminderListResponse;
  return (data.site_reminders ?? [])
    .map(mapSiteReminder)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Toggles a reminder's is_done through the BFF proxy. Returns the canonical
 * reminder echoed back by the server.
 */
export async function patchSiteReminderDone(
  projectId: string,
  reminderId: string,
  isDone: boolean,
): Promise<SiteReminder> {
  const { getApiUrl } = await import("./query-client");
  const url = new URL(
    `/api/site-reminders/${encodeURIComponent(projectId)}/${encodeURIComponent(reminderId)}`,
    getApiUrl(),
  ).toString();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ is_done: isDone }),
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Network request failed";
    throw new SiteReminderApiError(message, 0);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new SiteReminderApiError(
      body.error || `Failed to update site reminder (${response.status})`,
      response.status,
    );
  }
  const data = (await response.json()) as RawSiteReminder;
  return mapSiteReminder(data);
}
