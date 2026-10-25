import { QueryClient, QueryFunction } from "@tanstack/react-query";

/** Published OUVRO server, used when no build-time domain is supplied. */
export const PRODUCTION_API_HOST = "site-scout--clivegpalmer.replit.app";

/**
 * Gets the base URL for the Express API server (e.g., "http://localhost:3000")
 * @returns {string} The API base URL
 */
export function getApiUrl(): string {
  // Web callbacks and browser sessions use the same public origin as the UI.
  // Metro forwards /api to Express in development; production serves both.
  if (typeof window !== "undefined" && window.location?.protocol === "https:") {
    return `${window.location.origin}/`;
  }
  // Release builds (TestFlight/App Store and the published bundle) always use
  // the published OUVRO server. The App Store launch injects the private
  // workspace dev domain as EXPO_PUBLIC_DOMAIN, which phones cannot reach.
  const host =
    typeof __DEV__ !== "undefined" && __DEV__
      ? process.env.EXPO_PUBLIC_DOMAIN || PRODUCTION_API_HOST
      : PRODUCTION_API_HOST;

  const url = new URL(`https://${host}`);

  return url.href;
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  route: string,
  data?: unknown | undefined,
): Promise<Response> {
  const baseUrl = getApiUrl();
  const url = new URL(route, baseUrl);

  const res = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const baseUrl = getApiUrl();
    const url = new URL(queryKey.join("/") as string, baseUrl);

    const res = await fetch(url, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
