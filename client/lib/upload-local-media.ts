import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { uploadFileToSignedUrl } from "./archidoc-api";

/** Native uploads stream the local file using the same foreground transport as observations. */
export async function uploadLocalMedia(
  uploadUrl: string,
  localUri: string,
  mimeType: string,
): Promise<void> {
  if (Platform.OS === "web") {
    const response = await fetch(localUri);
    if (!response.ok) throw new Error("Could not read local attachment");
    await uploadFileToSignedUrl(uploadUrl, await response.blob(), mimeType);
    return;
  }
  const response = await FileSystem.uploadAsync(uploadUrl, localUri, {
    httpMethod: "PUT",
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    sessionType: FileSystem.FileSystemSessionType.FOREGROUND,
    headers: { "Content-Type": mimeType },
  });
  if (!response || response.status < 200 || response.status >= 300) {
    // Do not expose signed URLs or storage response bodies in persisted errors.
    throw new Error(
      `Attachment upload failed (${response?.status ?? "no response"})`,
    );
  }
}
