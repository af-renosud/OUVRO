import { fetchProjectRooms } from "./archidoc-api";
import type { ProjectRoom } from "./archidoc-types";

export interface ProjectRoomListResult {
  rooms: ProjectRoom[];
  fromCache: boolean;
  cachedAt: string | null;
}

export class OfflineProjectRoomsService {
  // Room reads remain disabled until per-user identity is established. Do not
  // restore the old project-only durable cache (or silently serve it on errors).
  async getRoomsOfflineFirst(projectId: string): Promise<ProjectRoomListResult> {
    const rooms = await fetchProjectRooms(projectId);
    return { rooms, fromCache: false, cachedAt: null };
  }
}

export const offlineProjectRoomsService = new OfflineProjectRoomsService();

export function getProjectRoomsOfflineFirst(
  projectId: string,
): Promise<ProjectRoomListResult> {
  return offlineProjectRoomsService.getRoomsOfflineFirst(projectId);
}