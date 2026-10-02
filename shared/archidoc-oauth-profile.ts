export const ARCHIDOC_ISSUER = "https://archiouvro.com";
export const ARCHIDOC_AUDIENCE = `${ARCHIDOC_ISSUER}/api/ouvro`;
export const ARCHIDOC_PRODUCTION_CALLBACK =
  "https://site-scout--clivegpalmer.replit.app/api/auth/archidoc/callback";
export const ARCHIDOC_DEV_ORIGIN =
  "https://9e7c5f6c-2648-453a-a615-dfd4e879ed8d-00-2o2glazxnwp0u.riker.replit.dev";
export const OUVRO_DEV_ORIGIN =
  "https://1bc12285-51be-45e6-8280-f1108f78c1ea-00-1m5ohoxt9q835.kirk.replit.dev";
export const ARCHIDOC_DEV_CALLBACK = `${OUVRO_DEV_ORIGIN}/api/auth/archidoc/callback`;
export const OUVRO_DEV_INTEGRATION_PROJECT = "ouvro-dev-integration-project";
export const OUVRO_DEV_ROOMS_PATH = "/archidoc-dev-rooms";
export type OAuthProfile = "production" | "development";
export function oauthProfile(
  environment: string | undefined,
  enabled: string | undefined,
): OAuthProfile {
  return environment === "development" && enabled === "true"
    ? "development"
    : "production";
}
export function nativeDevTestEnabled(
  environment: string | undefined,
  enabled: string | undefined,
  platform: string,
): boolean {
  return (
    platform !== "web" && oauthProfile(environment, enabled) === "development"
  );
}
export function oauthOrigin(profile: OAuthProfile) {
  return profile === "development" ? ARCHIDOC_DEV_ORIGIN : ARCHIDOC_ISSUER;
}
export function oauthCallback(profile: OAuthProfile) {
  return profile === "development"
    ? ARCHIDOC_DEV_CALLBACK
    : ARCHIDOC_PRODUCTION_CALLBACK;
}
export const discoveryPaths = {
  authorization_endpoint: "/oauth/authorize",
  device_authorization_endpoint: "/oauth/device_authorization",
  token_endpoint: "/oauth/token",
  introspection_endpoint: "/oauth/introspect",
  revocation_endpoint: "/oauth/revoke",
} as const;
export function validateDiscovery(
  metadata: unknown,
  profile: OAuthProfile,
): void {
  const origin = oauthOrigin(profile);
  if (
    !metadata ||
    typeof metadata !== "object" ||
    (metadata as Record<string, unknown>).issuer !== ARCHIDOC_ISSUER
  )
    throw new Error("OAUTH_DISCOVERY_INVALID");
  for (const [field, path] of Object.entries(discoveryPaths)) {
    const value = (metadata as Record<string, unknown>)[field];
    if (typeof value !== "string" || value !== `${origin}${path}`)
      throw new Error("OAUTH_DISCOVERY_INVALID");
  }
}
