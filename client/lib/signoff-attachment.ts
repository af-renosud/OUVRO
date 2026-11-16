import { MAX_SIGNOFF_FILE, signoffMime } from "../../shared/signoffs";

export function validateSignoffFile(mimeType: string, size: number) {
  signoffMime.parse(mimeType);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_SIGNOFF_FILE)
    throw new Error(
      "Files must be PDF, JPEG, PNG or WebP, no larger than 15 MiB.",
    );
}

/**
 * Expo fetch supports byte-backed File parts, not RN's legacy { uri } parts.
 * Keep metadata separate from the durable file's opaque on-device filename.
 */
export function nativeSignoffPart(
  file: { name: string; mimeType: string; size: number },
  readBytes: () => Promise<Uint8Array>,
) {
  validateSignoffFile(file.mimeType, file.size);
  return {
    name: file.name,
    type: file.mimeType,
    async bytes() {
      const bytes = await readBytes();
      if (bytes.byteLength !== file.size)
        throw new Error(
          "The saved attachment has changed. Nothing was submitted.",
        );
      return bytes;
    },
  };
}
