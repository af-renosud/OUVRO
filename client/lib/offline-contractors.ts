import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { DurableQueueStore } from "./durable-queue-store";
import { fetchContractors } from "./archidoc-api";
import type { Contractor, CachedContractorList } from "./archidoc-types";

const CACHE_LOCAL_ID = "contractors";

export interface ContractorListResult {
  contractors: Contractor[];
  /** True when the list was served from the on-device cache (stale data). */
  fromCache: boolean;
  /** ISO timestamp of the last successful server fetch, if any. */
  cachedAt: string | null;
}

/**
 * Offline-first store for the global contractor list ("Entreprise / Lot"
 * picker). Read-only: mirrors the list-cache half of offline-reminders —
 * one durable entry (localId === "contractors") refreshed after every
 * successful fetch and served as a fallback when the network is down.
 * Refreshes automatically on NetInfo reconnect.
 */
export class OfflineContractorsService {
  private cache: CachedContractorList | null = null;
  private store = new DurableQueueStore<CachedContractorList>(
    "ouvro_contractor_list",
    "ouvro_contractors",
    "OfflineContractors",
  );

  private isInitialized = false;
  private refreshPromise: Promise<Contractor[]> | null = null;
  private initializePromise: Promise<void> | null = null;
  private netInfoUnsubscribe: (() => void) | null = null;

  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    if (!this.initializePromise) {
      this.initializePromise = this.loadCache().finally(() => {
        this.initializePromise = null;
      });
    }
    return this.initializePromise;
  }

  private async loadCache(): Promise<void> {
    try {
      const entries = await this.store.load();
      this.cache = entries.find((e) => e.localId === CACHE_LOCAL_ID) ?? null;
      // Discard the legacy seeded list; it is not safe to offer fake IDs offline.
      if (this.cache?.contractors.some((c) => /^ent-[1-5]$/.test(c.id))) {
        this.cache = null;
        await this.store.save([]);
      }
      this.isInitialized = true;

      this.netInfoUnsubscribe = NetInfo.addEventListener(
        (state: NetInfoState) => {
          if (state.isConnected) {
            this.refreshFromServer().catch(() => {});
          }
        },
      );
    } catch (error: unknown) {
      console.error("[OfflineContractors] Initialization error:", error);
      this.isInitialized = true;
    }
  }

  destroy(): void {
    if (this.netInfoUnsubscribe) {
      this.netInfoUnsubscribe();
      this.netInfoUnsubscribe = null;
    }
    this.isInitialized = false;
  }

  getCached(): CachedContractorList | null {
    return this.cache;
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  /**
   * Fetches the contractor list from the BFF and refreshes the durable
   * cache. Throws on failure so the caller can fall back to cached data.
   */
  async refreshFromServer(): Promise<Contractor[]> {
    if (!this.refreshPromise) {
      this.refreshPromise = this.fetchAndCache().finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  private async fetchAndCache(): Promise<Contractor[]> {
      const fresh = await fetchContractors();
      if (fresh.some((c) => /^ent-[1-5]$/.test(c.id))) {
        throw new Error("Contractor endpoint returned legacy sample data.");
      }
      const entry: CachedContractorList = {
        localId: CACHE_LOCAL_ID,
        contractors: fresh,
        cachedAt: new Date().toISOString(),
      };
      this.cache = entry;
      await this.store.save([entry]);
      this.store.emit("listUpdated");
      return fresh;
  }

  /**
   * Offline-first read: try the server, fall back to the durable cache when
   * the fetch fails. Throws only when the fetch fails AND no cache exists,
   * so callers keep an explicit error state (no silent empty list).
   */
  async getContractorsOfflineFirst(): Promise<ContractorListResult> {
    await this.initialize();
    try {
      const fresh = await this.refreshFromServer();
      return {
        contractors: fresh,
        fromCache: false,
        cachedAt: this.cache?.cachedAt ?? null,
      };
    } catch (err: unknown) {
      if (this.cache) {
        return {
          contractors: this.cache.contractors,
          fromCache: true,
          cachedAt: this.cache.cachedAt,
        };
      }
      throw err;
    }
  }
}

export const offlineContractorsService = new OfflineContractorsService();

/** Convenience queryFn for TanStack Query consumers. */
export function getContractorsOfflineFirst(): Promise<ContractorListResult> {
  return offlineContractorsService.getContractorsOfflineFirst();
}
