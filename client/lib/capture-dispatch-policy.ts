/**
 * Old queues are not migration input for the delegated photo pilot. Check before
 * changing state or touching media. No affirmative server permission => paused.
 */
export async function legacyCaptureDispatchAllowed(): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return true;
  return readLegacyDispatchPermission(async () => {
    const { getApiUrl } = await import("./query-client");
    return fetch(new URL("/api/health", getApiUrl()), {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
  });
}

export async function readLegacyDispatchPermission(
  readHealth: () => Promise<Response>,
): Promise<boolean> {
  try {
    const response = await readHealth();
    return (
      response.ok && response.headers.get("X-Ouvro-Pilot-Boundary") === "false"
    );
  } catch {
    return false;
  }
}
