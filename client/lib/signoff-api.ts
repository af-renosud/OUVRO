import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { nativeSignoffPart, validateSignoffFile } from "./signoff-attachment";
import { getApiUrl } from "./query-client";
import {
  SignoffStore,
  type LocalSignoffFile,
  type SignoffDraft,
} from "./signoff-store";
import {
  MAX_SIGNOFF_FILE,
  signoffMime,
  attachmentSchema,
  signoffRecordSchema,
  type SignoffPayload,
  type SignoffRecipient,
  type SignoffRecord,
  type SignoffList,
} from "../../shared/signoffs";

export class SignoffApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(
      {
        SIGNOFF_SUBMISSION_MISMATCH:
          "This saved instruction does not match its project or submission key. Nothing was resent.",
        SIGNOFF_SIGNING_UNAVAILABLE:
          "The server cannot prepare this instruction right now. Your local draft is safe.",
        SIGNOFFS_DISABLED:
          "Site sign-offs are currently disabled. Your local draft is safe.",
      }[code] ??
        (status === 409
          ? "The recipient or submission changed. Check ARCHIDOC; do not create a replacement automatically."
          : status === 410
            ? "This sign-off was deleted in ARCHIDOC. Its identity is retained; it cannot be recreated."
            : status === 404
              ? "Sign-off or project unavailable. The ARCHIDOC integration may not yet be published."
              : status === 401 || status === 403
                ? "ARCHIDOC refused the company connection or access to this project. Your local draft is safe; no individual sign-in is required."
                : "Unable to confirm the request. Check status before retrying; your saved draft remains available."),
    );
  }
}
const path = (projectId: string) =>
  `/api/signoffs/${encodeURIComponent(projectId)}`;
async function request(
  projectId: string,
  suffix = "",
  method = "GET",
  body?: unknown,
) {
  const response = await fetch(
    new URL(path(projectId) + suffix, getApiUrl()).toString(),
    {
      method,
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    },
  );
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw new SignoffApiError(
      response.status,
      result?.error ?? "SIGNOFF_REQUEST_FAILED",
    );
  if (!result) throw new SignoffApiError(502, "INVALID_RESPONSE");
  return result;
}
function record(
  body: unknown,
  projectId: string,
  id?: number,
  key?: string,
): SignoffRecord {
  const parsed = signoffRecordSchema.parse(
    (body as { signoff?: unknown }).signoff,
  );
  if (
    parsed.project_id !== projectId ||
    (id !== undefined && parsed.id !== id) ||
    (key !== undefined && parsed.request_key !== key)
  )
    throw new Error("Mismatched sign-off response");
  return parsed;
}
export const signoffApi = {
  async freezeAuthority(projectId: string, key: string): Promise<string> {
    const result = await request(projectId, "/authority", "POST", {
      request_key: key,
    });
    if (typeof result.authority !== "string")
      throw new Error("Invalid authority response");
    return result.authority;
  },
  async recipients(projectId: string): Promise<SignoffRecipient[]> {
    const body = await request(projectId, "/recipients");
    if (!Array.isArray(body.contractors))
      throw new Error("Invalid recipient directory");
    return body.contractors;
  },
  async list(projectId: string, before?: number): Promise<SignoffList> {
    const body = await request(projectId, before ? `?before_id=${before}` : "");
    if (
      !Array.isArray(body.signoffs) ||
      !body.signoffs.every(
        (r: { id: number; request_key: string }) =>
          Number.isSafeInteger(r.id) &&
          r.id > 0 &&
          typeof r.request_key === "string",
      ) ||
      (body.next_before_id !== null &&
        !Number.isSafeInteger(body.next_before_id))
    )
      throw new Error("Invalid sign-off list");
    return body;
  },
  async detail(projectId: string, id: number) {
    return record(await request(projectId, `/${id}`), projectId, id);
  },
  async lookup(projectId: string, key: string) {
    return record(
      await request(projectId, `/submissions/${encodeURIComponent(key)}`),
      projectId,
      undefined,
      key,
    );
  },
  async create(projectId: string, payload: SignoffPayload, authority: string) {
    return record(
      await request(projectId, "", "POST", { ...payload, authority }),
      projectId,
      undefined,
      payload.request_key,
    );
  },
  async send(projectId: string, id: number) {
    // Recheck on every explicit press. Upstream additionally guarantees idempotency.
    return record(
      await request(projectId, `/${id}/send`, "POST", {}),
      projectId,
      id,
    );
  },
  async upload(projectId: string, file: LocalSignoffFile) {
    validateSignoffFile(file.mimeType, file.size);
    const form = new FormData();
    if (Platform.OS === "web") {
      const blob = await (await fetch(file.uri)).blob();
      form.append("file", blob, file.name);
    } else {
      const localFile = new File(file.uri);
      // Expo's multipart encoder accepts the File bytes interface.
      form.append(
        "file",
        nativeSignoffPart(file, () => localFile.bytes()) as unknown as Blob,
      );
    }
    const response = await fetch(
      new URL(path(projectId) + "/attachments", getApiUrl()).toString(),
      {
        method: "POST",
        credentials: "omit",
        body: form,
        signal: AbortSignal.timeout(60000),
      },
    );
    const body = await response.json().catch(() => null);
    if (!response.ok)
      throw new SignoffApiError(
        response.status,
        body?.error ?? "UPLOAD_FAILED",
      );
    return attachmentSchema.parse(body?.attachment);
  },
};
export const signoffStore = new SignoffStore(AsyncStorage, signoffApi);
export function newSignoffDraft(
  projectId: string,
  projectName: string,
): SignoffDraft {
  const id = `signoff_${Date.now()}_${Math.random().toString(36).slice(2, 14)}`;
  return {
    localId: id,
    projectId,
    projectName,
    updatedAt: new Date().toISOString(),
    frozen: false,
    attempted: false,
    files: [],
    payload: {
      request_key: id,
      contractor_id: "",
      contractor_contact_id: null,
      recipient_email: "",
      direction: "architect_to_contractor",
      title: "",
      description: "",
      ff_item_id: null,
      is_authorized: false,
      attachments: [],
      send_now: false,
    },
  };
}
/** The picker is local-only. It never uploads until Save only / Send now. */
export async function pickSignoffFile(): Promise<LocalSignoffFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const mimeType = signoffMime.parse(asset.mimeType);
  if (!asset.size || asset.size > MAX_SIGNOFF_FILE)
    throw new Error(
      "Files must be PDF, JPEG, PNG or WebP, no larger than 15 MiB.",
    );
  const id = `file_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  let uri = asset.uri;
  if (Platform.OS !== "web") {
    const dir = `${FileSystem.documentDirectory}ouvro_signoff_files/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    uri = `${dir}${id}`;
    await FileSystem.copyAsync({ from: asset.uri, to: uri });
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.size !== asset.size)
      throw new Error("The attachment could not be saved locally.");
  } else {
    const blob = asset.file ?? (await (await fetch(asset.uri)).blob());
    uri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Unable to retain attachment"));
      reader.readAsDataURL(blob);
    });
  }
  return { id, uri, name: asset.name, mimeType, size: asset.size };
}

/** Capture is local-only; do not dispatch an instruction from the camera. */
export async function takeSignoffPhoto(): Promise<LocalSignoffFile | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted)
    throw new Error(
      "Camera access is disabled. Allow camera access for OUVRO in Settings, or use Add a file.",
    );
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    allowsEditing: false,
    quality: 0.85,
    exif: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const mimeType = asset.mimeType ?? "image/jpeg";
  const info = await FileSystem.getInfoAsync(asset.uri);
  if (!info.exists) throw new Error("The camera photo could not be read.");
  validateSignoffFile(mimeType, info.size);
  const id = `file_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const extension = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  }[mimeType];
  if (!extension) throw new Error("The camera must produce JPEG, PNG or WebP.");
  if (!FileSystem.documentDirectory)
    throw new Error(
      "Device storage is unavailable. The photo was not attached.",
    );
  const dir = `${FileSystem.documentDirectory}ouvro_signoff_files/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const uri = `${dir}${id}.${extension}`;
  await FileSystem.copyAsync({ from: asset.uri, to: uri });
  const retained = await FileSystem.getInfoAsync(uri);
  if (!retained.exists || retained.size !== info.size)
    throw new Error("The photo could not be saved locally.");
  return {
    id,
    uri,
    name: `Site-photo-${Date.now()}.${extension}`,
    mimeType,
    size: info.size,
  };
}
