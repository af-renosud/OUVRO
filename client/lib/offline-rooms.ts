import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  fetchProjectRooms,
  fetchProjectRoomsWithKey,
  ProjectRoomsApiError,
} from "./archidoc-api";
import {
  authStatus,
  clearRoomAccess,
  offlineRoomSnapshot,
  roomCache,
  nativeOAuth,
  roomAccessEpoch,
} from "./archidoc-auth";
import { OAuthError } from "./archidoc-oauth-protocol";
import { Platform } from "react-native";
import type { ProjectRoom } from "./archidoc-types";
import { isUserGrantDenial } from "./auth-access-policy";

export interface ProjectRoomListResult {
  rooms: ProjectRoom[];
  fromCache: boolean;
  cachedAt: string | null;
  /** "key": loaded automatically, no sign-in needed. */
  source?: "key" | "signin";
}

const KEY_ROOMS_PREFIX = "ouvro_key_rooms_v1_";

async function readKeyRoomsCopy(
  projectId: string,
): Promise<{ rooms: ProjectRoom[]; cachedAt: string } | undefined> {
  try {
    const raw = await AsyncStorage.getItem(KEY_ROOMS_PREFIX + projectId);
    const copy = raw ? JSON.parse(raw) : undefined;
    return copy &&
      Array.isArray(copy.rooms) &&
      typeof copy.cachedAt === "string"
      ? copy
      : undefined;
  } catch {
    return undefined;
  }
}

export class OfflineProjectRoomsService {
  async getRoomsOfflineFirst(
    projectId: string,
  ): Promise<ProjectRoomListResult> {
    // Automatic list through the integration key; sign-in is only a fallback
    // while ARCHIDOC still requires a user session for rooms.
    try {
      const rooms = await fetchProjectRoomsWithKey(projectId);
      if (rooms) {
        const cachedAt = new Date().toISOString();
        await AsyncStorage.setItem(
          KEY_ROOMS_PREFIX + projectId,
          JSON.stringify({ rooms, cachedAt }),
        ).catch(() => {});
        return { rooms, fromCache: false, cachedAt: null, source: "key" };
      }
    } catch (error) {
      if (error instanceof ProjectRoomsApiError) throw error;
      // Network failure: use the last automatic copy if there is one.
      const copy = await readKeyRoomsCopy(projectId);
      if (copy)
        return {
          rooms: copy.rooms,
          fromCache: true,
          cachedAt: copy.cachedAt,
          source: "key",
        };
    }
    const initialEpoch = roomAccessEpoch(projectId);
    try {
      let status = await authStatus(projectId);
      if (!status.enabled || !status.connected)
        throw new OAuthError(
          status.enabled ? "LOGIN_REQUIRED" : "ROOM_AUTH_UNAVAILABLE",
        );
      if (initialEpoch !== roomAccessEpoch(projectId))
        throw new OAuthError("CANCELLED");
      const epoch = roomAccessEpoch(projectId);
      let rooms: ProjectRoom[];
      try {
        rooms = await fetchProjectRooms(projectId);
      } catch (error) {
        if (
          error instanceof ProjectRoomsApiError &&
          error.status === 401 &&
          error.code === "invalid_token" &&
          Platform.OS !== "web"
        ) {
          clearRoomAccess(projectId, true);
          await nativeOAuth.refresh(projectId);
          status = await authStatus(projectId);
          if (epoch !== roomAccessEpoch(projectId))
            throw new OAuthError("CANCELLED");
          rooms = await fetchProjectRooms(projectId);
        } else throw error;
      }
      if (epoch !== roomAccessEpoch(projectId))
        throw new OAuthError("CANCELLED");
      if (
        !status.subject ||
        !status.expiresAt ||
        status.expiresAt <= Date.now()
      )
        throw new OAuthError("LOGIN_REQUIRED");
      roomCache.set(
        status.subject,
        projectId,
        rooms,
        status.expiresAt,
        Date.now(),
      );
      return { rooms, fromCache: false, cachedAt: null };
    } catch (error) {
      // The operation was already invalidated. Invalidating again would cancel
      // concurrent status checks and recursively restart active room observers.
      if (error instanceof OAuthError && error.code === "CANCELLED")
        throw error;
      const denied =
        error instanceof ProjectRoomsApiError &&
        [401, 403, 404].includes(error.status);
      if (
        denied ||
        (error instanceof OAuthError && error.code !== "NETWORK_OFFLINE")
      ) {
        const configurationError =
          (error instanceof ProjectRoomsApiError ||
            error instanceof OAuthError) &&
          error.code === "INVALID_INTEGRATION_CREDENTIAL";
        clearRoomAccess(projectId, false, configurationError);
        if (
          denied &&
          isUserGrantDenial(error.status, error.code) &&
          Platform.OS !== "web"
        )
          await nativeOAuth.forget(projectId);
      }
      // Only transport errors plus an explicit offline signal may use a snapshot.
      if (
        error instanceof TypeError ||
        (error instanceof OAuthError && error.code === "NETWORK_OFFLINE")
      ) {
        const snapshot = await offlineRoomSnapshot(projectId);
        if (snapshot)
          return {
            rooms: snapshot.value,
            fromCache: true,
            cachedAt: snapshot.cachedAt,
          };
      }
      throw error;
    }
  }
}

export const offlineProjectRoomsService = new OfflineProjectRoomsService();

export function getProjectRoomsOfflineFirst(
  projectId: string,
): Promise<ProjectRoomListResult> {
  return offlineProjectRoomsService.getRoomsOfflineFirst(projectId);
}
