import { AppState, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import NetInfo from "@react-native-community/netinfo";
import { getApiUrl, queryClient } from "./query-client";
import {
  NativeOAuth,
  OAuthError,
  trustedBrowserUrl,
  type Status,
} from "./archidoc-oauth-protocol";
import { RoomAccessCache } from "./room-access-cache";
import type { ProjectRoom } from "./archidoc-types";
import {
  AccessGeneration,
  WebLogoutBarrier,
  WEB_LOGOUT_KEY,
  isUserGrantDenial,
  prepareWebConnection,
} from "./auth-access-policy";
import { oauthProfile } from "../../shared/archidoc-oauth-profile";

export const roomCache = new RoomAccessCache<ProjectRoom[]>();
const listeners = new Set<
  (project?: string, connectionPreserved?: boolean) => void
>();
const verified = new Map<string, Status>();
const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const accessGeneration = new AccessGeneration();
const webBarrier =
  Platform.OS === "web"
    ? new WebLogoutBarrier({
        getItem: (key) => window.localStorage.getItem(key),
        setItem: (key, value) => window.localStorage.setItem(key, value),
        removeItem: (key) => window.localStorage.removeItem(key),
      })
    : undefined;
export function roomAccessEpoch(project: string) {
  return accessGeneration.capture(project);
}
export function onRoomAccessLoss(
  listener: (project?: string, connectionPreserved?: boolean) => void,
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function clearRoomAccess(
  project?: string,
  renewal = false,
  connectionPreserved = false,
) {
  if (!renewal) accessGeneration.clear(project);
  roomCache.clear(project);
  if (project) {
    verified.delete(project);
    clearTimeout(expiryTimers.get(project));
    expiryTimers.delete(project);
  } else {
    verified.clear();
    expiryTimers.forEach(clearTimeout);
    expiryTimers.clear();
  }
  // Cancel in-flight queries before removing them; screens also mask data on errors.
  if (!renewal) {
    void queryClient.cancelQueries({
      queryKey: project
        ? ["archidoc-project-rooms", project]
        : ["archidoc-project-rooms"],
    });
    queryClient.removeQueries({
      queryKey: project
        ? ["archidoc-project-rooms", project]
        : ["archidoc-project-rooms"],
    });
  }
  listeners.forEach((listener) =>
    listener(project, renewal || connectionPreserved),
  );
}
export const safeFetch: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};
const profile = oauthProfile(
  process.env.NODE_ENV,
  process.env.EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED,
);
const STORE_KEY = `ouvro.archidoc.oauth.v2.${profile}`;
export const nativeOAuth = new NativeOAuth({
  profile,
  fetch: safeFetch,
  base: getApiUrl,
  now: Date.now,
  read: async () => {
    if (Platform.OS === "web" || !(await SecureStore.isAvailableAsync()))
      throw new OAuthError("SECURE_STORAGE_UNAVAILABLE");
    return SecureStore.getItemAsync(STORE_KEY);
  },
  write: (value) =>
    SecureStore.setItemAsync(STORE_KEY, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  clear: () => SecureStore.deleteItemAsync(STORE_KEY),
  invalidate: clearRoomAccess,
});
export function rememberStatus(project: string, status: Status) {
  if (
    !status.enabled ||
    !status.connected ||
    !status.subject ||
    status.projectId !== project ||
    !Number.isFinite(status.expiresAt) ||
    status.expiresAt! <= Date.now()
  ) {
    if (verified.has(project)) clearRoomAccess(project);
    return;
  }
  const other = [...verified.values()].find(
    (s) => s.subject !== status.subject,
  );
  if (other) {
    clearRoomAccess();
    throw new OAuthError("DISCONNECT_OTHER_ACCOUNT_FIRST");
  }
  verified.set(project, status);
  clearTimeout(expiryTimers.get(project));
  expiryTimers.set(
    project,
    setTimeout(
      () => clearRoomAccess(project),
      Math.max(0, status.expiresAt! - Date.now()),
    ),
  );
}
export async function authStatus(project: string): Promise<Status> {
  const epoch = roomAccessEpoch(project);
  let status: Status;
  if (Platform.OS !== "web") {
    let grant = await nativeOAuth.grant(project);
    if (grant && grant.expiresAt <= Date.now())
      grant = await nativeOAuth.refresh(project);
    try {
      status = await nativeOAuth.status(project, grant?.access_token);
    } catch (e) {
      if (e instanceof OAuthError && isUserGrantDenial(e.status, e.code))
        await nativeOAuth.forget(project);
      else if (
        e instanceof OAuthError &&
        e.code === "INVALID_INTEGRATION_CREDENTIAL"
      )
        clearRoomAccess(project, false, true);
      throw e;
    }
    if (grant && status.connected && status.subject !== grant.subject) {
      await nativeOAuth.forget(project);
      throw new OAuthError("IDENTITY_CHANGED");
    }
  } else {
    const res = await safeFetch(
      new URL(
        `/api/auth/archidoc/status?projectId=${encodeURIComponent(project)}`,
        getApiUrl(),
      ).toString(),
      { credentials: "include" },
    );
    if (!res.ok) {
      clearRoomAccess(project);
      throw new OAuthError("STATUS_FAILED", res.status);
    }
    status = await res.json();
    status.normalWritesEnabled = res.headers.get("X-Ouvro-Normal-Writes") === "true";
    status.normalConsentEnabled = res.headers.get("X-Ouvro-Normal-Consent") === "true";
    if (webBarrier?.isBlocked())
      status = {
        ...status,
        connected: false,
        subject: undefined,
        expiresAt: undefined,
      };
  }
  if (epoch !== roomAccessEpoch(project)) throw new OAuthError("CANCELLED");
  rememberStatus(project, status);
  return status;
}
export async function nativeRoomHeaders(
  project: string,
): Promise<Record<string, string>> {
  if (Platform.OS === "web") return {};
  const grant = await nativeOAuth.grant(project);
  if (!grant || grant.expiresAt <= Date.now())
    throw new OAuthError("LOGIN_REQUIRED");
  return { Authorization: `Bearer ${grant.access_token}` };
}
export async function connectWeb(project: string, writeConsent = false) {
  if (!webBarrier) throw new OAuthError("WEB_ONLY");
  const url = await prepareWebConnection({
    barrier: webBarrier,
    generation: () => roomAccessEpoch(project),
    status: () => authStatus(project),
    resetSession: async (csrf) => {
      const res = await safeFetch(
        new URL("/api/auth/archidoc/logout", getApiUrl()).toString(),
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: "{}",
        },
      );
      // HTTP success guarantees local server session removal; remote revocation
      // confirmation is independent and may legitimately be false.
      return res.ok;
    },
    start: async (csrf) => {
      const res = await safeFetch(
        new URL(writeConsent ? "/api/auth/archidoc/normal/start" : "/api/auth/archidoc/start", getApiUrl()).toString(),
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ projectId: project }),
        },
      );
      if (!res.ok) throw new OAuthError("CONNECTION_FAILED", res.status);
      const body = await res.json();
      return trustedBrowserUrl(
        body.authorizationUrl,
        "/oauth/authorize",
        profile,
      );
    },
  });
  window.location.assign(url);
}

/** Recheck current access before every upload/save, never silently upgrade. */
export async function normalWriteCredentials(project: string, subject?: string) {
  const status = await authStatus(project);
  if (!status.normalWritesEnabled) throw new OAuthError("NORMAL_WRITES_NOT_READY");
  if (!status.connected || !status.writeConnected || !status.subject)
    throw new OAuthError("WRITE_CONSENT_REQUIRED");
  if (subject && subject !== status.subject) throw new OAuthError("IDENTITY_CHANGED");
  const headers = Platform.OS === "web"
    ? { "X-CSRF-Token": status.csrfToken! }
    : await nativeRoomHeaders(project);
  if (Platform.OS === "web" && !status.csrfToken) throw new OAuthError("CSRF_REQUIRED");
  return { projectId: project, subject: status.subject, headers };
}
export async function logoutArchidoc(): Promise<boolean> {
  if (Platform.OS !== "web") return nativeOAuth.logout();
  clearRoomAccess();
  let storageFailed = false;
  try {
    webBarrier?.logout();
  } catch {
    storageFailed = true;
  }
  try {
    const res = await safeFetch(
      new URL("/api/auth/archidoc/status", getApiUrl()).toString(),
      { credentials: "include" },
    );
    if (!res.ok) return false;
    const status = await res.json();
    if (!status.csrfToken) return false;
    const out = await safeFetch(
      new URL("/api/auth/archidoc/logout", getApiUrl()).toString(),
      {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": status.csrfToken,
        },
        body: "{}",
      },
    );
    return out.ok && (await out.json()).revocationConfirmed === true;
  } catch {
    return false;
  } finally {
    clearRoomAccess();
    if (storageFailed) throw new OAuthError("LOCAL_LOGOUT_STORAGE_UNAVAILABLE");
  }
}
export async function offlineRoomSnapshot(project: string) {
  const network = await NetInfo.fetch();
  // Fetch exceptions/timeouts alone are not evidence of offline operation.
  const offline =
    network.isConnected === false || network.isInternetReachable === false;
  const status = verified.get(project);
  return status?.subject
    ? roomCache.offline(status.subject, project, Date.now(), offline)
    : undefined;
}
AppState.addEventListener("change", (state) => {
  if (state === "active")
    for (const [project, status] of verified)
      if (status.expiresAt! <= Date.now()) clearRoomAccess(project);
});
if (Platform.OS === "web" && typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (
      (event.key === WEB_LOGOUT_KEY || event.key === null) &&
      webBarrier?.isBlocked()
    )
      clearRoomAccess();
  });
}
