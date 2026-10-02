import { Platform } from "react-native";
import * as MediaLibrary from "expo-media-library/legacy";

let deniedOnce = false;

/**
 * Best-effort save of a captured photo/video to the device camera roll, so
 * media taken inside OUVRO also lands in the user's normal photo library
 * (and gets backed up by Google Photos / iCloud). Never throws and never
 * blocks the ARCHIDOC capture/sync flow — failures are only logged.
 */
export async function saveToCameraRoll(uri: string): Promise<void> {
  if (Platform.OS === "web" || !uri) return;
  try {
    // Add-only access is enough (no need to read the user's library).
    let perm = await MediaLibrary.getPermissionsAsync(true);
    if (!perm.granted) {
      if (deniedOnce) return; // don't nag on every capture in this session
      perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) {
        deniedOnce = true;
        if (__DEV__)
          console.log("[CameraRoll] Permission denied — skipping save");
        return;
      }
    }
    await MediaLibrary.saveToLibraryAsync(uri);
    if (__DEV__) console.log("[CameraRoll] Saved capture to camera roll");
  } catch (error) {
    console.warn("[CameraRoll] Failed to save capture:", error);
  }
}
