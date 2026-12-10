import { DurableQueueStore } from "./durable-queue-store";
import { fetchPvItems, PvItemsApiError } from "./pv-items-api";
import type { PvItemsEnvelope } from "@shared/pv-items";

type CachedPvList = {
  /** projectId */
  localId: string;
  envelope: PvItemsEnvelope;
  cachedAt: string;
};

export type PvViewState =
  | { kind: "loading" }
  | {
      kind: "data";
      envelope: PvItemsEnvelope;
      cachedAt: string;
      /** True when the latest refresh failed and cached data is shown. */
      stale: boolean;
      refreshError: PvItemsApiError | null;
    }
  | { kind: "error"; error: PvItemsApiError };

/**
 * Decides what the screen shows. A failed refresh with no cache is always an
 * error state (retryable unless the feature is missing), never an empty list.
 * "Not deployed" and "not found" override any cache: the cache is meaningless
 * if ARCHIDOC says the project or the feed does not exist.
 */
export function resolvePvView(
  cached: { envelope: PvItemsEnvelope; cachedAt: string } | null,
  error: PvItemsApiError | null,
): PvViewState {
  if (error && error.kind !== "unavailable") return { kind: "error", error };
  if (cached)
    return {
      kind: "data",
      envelope: cached.envelope,
      cachedAt: cached.cachedAt,
      stale: !!error,
      refreshError: error,
    };
  if (error) return { kind: "error", error };
  return { kind: "loading" };
}

/**
 * Per-project read-only cache of the last successful feed. The envelope holds
 * no media URLs (they are fetched per display), so it is safe to persist.
 */
class OfflinePvItemsService {
  private cache = new Map<string, CachedPvList>();
  private store = new DurableQueueStore<CachedPvList>(
    "ouvro_pv_items_lists",
    "ouvro_pv_items",
    "OfflinePvItems",
  );
  private loaded: Promise<void> | null = null;

  private ensureLoaded(): Promise<void> {
    if (!this.loaded)
      this.loaded = this.store.load().then((entries) => {
        for (const e of entries) this.cache.set(e.localId, e);
      });
    return this.loaded;
  }

  async getCached(projectId: string): Promise<CachedPvList | null> {
    await this.ensureLoaded();
    return this.cache.get(projectId) ?? null;
  }

  /** Throws PvItemsApiError; the cache is only replaced on success. */
  async refresh(projectId: string): Promise<CachedPvList> {
    await this.ensureLoaded();
    const envelope = await fetchPvItems(projectId);
    const entry: CachedPvList = {
      localId: projectId,
      envelope,
      cachedAt: new Date().toISOString(),
    };
    this.cache.set(projectId, entry);
    await this.store.save(Array.from(this.cache.values()));
    return entry;
  }
}

export const offlinePvItemsService = new OfflinePvItemsService();
