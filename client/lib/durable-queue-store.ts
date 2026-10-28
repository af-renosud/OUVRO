import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";

type EventListener = (event: string, data?: unknown) => void;

export class DurableQueueStore<T extends { localId: string }> {
  static async keys(prefix: string): Promise<string[]> {
    return (await AsyncStorage.getAllKeys()).filter((key) =>
      key.startsWith(prefix),
    );
  }

  private listeners: Set<EventListener> = new Set();
  private storageKey: string;
  private durableSubdir: string;
  private logPrefix: string;

  constructor(storageKey: string, durableSubdir: string, logPrefix: string) {
    this.storageKey = storageKey;
    this.durableSubdir = durableSubdir;
    this.logPrefix = logPrefix;
  }

  async load(): Promise<T[]> {
    try {
      const data = await AsyncStorage.getItem(this.storageKey);
      if (data) {
        return JSON.parse(data) as T[];
      }
      return [];
    } catch (error) {
      console.error(`[${this.logPrefix}] Load error:`, error);
      return [];
    }
  }

  /**
   * Default (lenient) mode preserves the historical behavior of swallowing
   * AsyncStorage write errors. Pass `{ strict: true }` when the caller is
   * about to release the source data (e.g. a recorder file) and must know
   * the metadata was durably stored.
   */
  async save(items: T[], opts?: { strict?: boolean }): Promise<void> {
    try {
      await AsyncStorage.setItem(this.storageKey, JSON.stringify(items));
    } catch (error) {
      console.error(`[${this.logPrefix}] Persist error:`, error);
      if (opts?.strict) throw error;
    }
  }

  /**
   * Copies a file into this queue's durable directory.
   *
   * Default (lenient) mode preserves the historical behavior of returning the
   * original URI when the copy fails. Pass `{ strict: true }` when the caller
   * is about to release the source file: the error is rethrown so the caller
   * can keep the source alive instead of persisting a doomed reference.
   */
  async copyToDurableStorage(
    uri: string,
    fileName: string,
    opts?: { strict?: boolean },
  ): Promise<string> {
    try {
      if (
        uri.startsWith("mock://") ||
        uri.includes(`/${this.durableSubdir}/`)
      ) {
        return uri;
      }

      const durableDir = `${FileSystem.documentDirectory}${this.durableSubdir}/`;
      const dirInfo = await FileSystem.getInfoAsync(durableDir);
      if (!dirInfo.exists) {
        await FileSystem.makeDirectoryAsync(durableDir, {
          intermediates: true,
        });
      }

      const uniqueFileName = `${Date.now()}_${fileName}`;
      const durableUri = `${durableDir}${uniqueFileName}`;

      await FileSystem.copyAsync({ from: uri, to: durableUri });

      // Trust nothing: confirm the copy actually landed before the caller
      // releases the source file.
      const copiedInfo = await FileSystem.getInfoAsync(durableUri);
      if (!copiedInfo.exists) {
        throw new Error(`Durable copy missing after copyAsync: ${durableUri}`);
      }

      if (__DEV__)
        console.log(
          `[${this.logPrefix}] Copied to durable storage:`,
          durableUri,
        );
      return durableUri;
    } catch (error) {
      console.error(
        `[${this.logPrefix}] Failed to copy to durable storage:`,
        error,
      );
      if (opts?.strict) {
        throw error instanceof Error
          ? error
          : new Error(`Durable copy failed for ${fileName}`);
      }
      return uri;
    }
  }

  async deleteFile(uri: string): Promise<void> {
    if (!uri || uri.startsWith("mock://")) return;
    try {
      await FileSystem.deleteAsync(uri, { idempotent: true });
    } catch (e) {
      if (__DEV__)
        console.warn(`[${this.logPrefix}] Failed to delete file:`, uri);
    }
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: string, data?: unknown): void {
    this.listeners.forEach((listener) => listener(event, data));
  }
}
