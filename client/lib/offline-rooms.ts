import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { DurableQueueStore } from "./durable-queue-store";
import { fetchProjectRooms } from "./archidoc-api";
import type { CachedProjectRoomList, ProjectRoom } from "./archidoc-types";

export interface ProjectRoomListResult {
  rooms: ProjectRoom[];
  fromCache: boolean;
  cachedAt: string | null;
}

export class OfflineProjectRoomsService {
  private cache = new Map<string, CachedProjectRoomList>();
  private refreshing = new Map<string, Promise<ProjectRoom[]>>();
  private initialized = false;
  private unsubscribe: (() => void) | null = null;
  private store = new DurableQueueStore<CachedProjectRoomList>(
    "ouvro_project_room_lists",
    "ouvro_rooms",
    "OfflineRooms",
  );

  async initialize(): Promise<void> {
    if (this.initialized) return;
    try {
      for (const entry of await this.store.load()) {
        if (entry.projectId && entry.localId === entry.projectId) {
          this.cache.set(entry.projectId, entry);
        }
      }
      this.unsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
        if (!state.isConnected) return;
        for (const projectId of this.cache.keys()) {
          this.refreshFromServer(projectId).catch(() => {});
        }
      });
    } finally {
      this.initialized = true;
    }
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.initialized = false;
  }

  async refreshFromServer(projectId: string): Promise<ProjectRoom[]> {
    const active = this.refreshing.get(projectId);
    if (active) return active;
    const request = (async () => {
      const rooms = await fetchProjectRooms(projectId);
      const entry: CachedProjectRoomList = {
        localId: projectId,
        projectId,
        rooms,
        cachedAt: new Date().toISOString(),
      };
      this.cache.set(projectId, entry);
      await this.store.save(Array.from(this.cache.values()), { strict: true });
      this.store.emit("listUpdated", { projectId });
      return rooms;
    })();
    this.refreshing.set(projectId, request);
    try {
      return await request;
    } finally {
      this.refreshing.delete(projectId);
    }
  }

  async getRoomsOfflineFirst(projectId: string): Promise<ProjectRoomListResult> {
    await this.initialize();
    try {
      const rooms = await this.refreshFromServer(projectId);
      return { rooms, fromCache: false, cachedAt: this.cache.get(projectId)?.cachedAt ?? null };
    } catch (error) {
      const cached = this.cache.get(projectId);
      if (!cached) throw error;
      return { rooms: cached.rooms, fromCache: true, cachedAt: cached.cachedAt };
    }
  }
}

export const offlineProjectRoomsService = new OfflineProjectRoomsService();

export function getProjectRoomsOfflineFirst(
  projectId: string,
): Promise<ProjectRoomListResult> {
  return offlineProjectRoomsService.getRoomsOfflineFirst(projectId);
}