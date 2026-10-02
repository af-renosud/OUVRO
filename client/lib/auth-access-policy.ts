// Nonsecret local logout barrier. Missing/unavailable storage fails closed.
export const WEB_LOGOUT_KEY = "ouvro.archidoc.disconnected.v1";
export class WebLogoutBarrier {
  private blocked = false;
  constructor(
    private storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  ) {}
  isBlocked() {
    try {
      return this.blocked || this.storage.getItem(WEB_LOGOUT_KEY) !== null;
    } catch {
      return true;
    }
  }
  revision() {
    return this.storage.getItem(WEB_LOGOUT_KEY);
  }
  logout() {
    this.blocked = true;
    this.storage.setItem(WEB_LOGOUT_KEY, `${Date.now()}.${Math.random()}`);
  }
  explicitConnect() {
    this.storage.removeItem(WEB_LOGOUT_KEY);
    this.blocked = false;
  }
}
export async function prepareWebConnection(d: {
  barrier: WebLogoutBarrier;
  generation: () => string;
  status: () => Promise<{ enabled: boolean; csrfToken?: string }>;
  resetSession: (csrf: string) => Promise<boolean>;
  start: (csrf: string) => Promise<string>;
}) {
  const generation = d.generation(),
    revision = d.barrier.revision();
  const current = () => {
    if (generation !== d.generation() || revision !== d.barrier.revision())
      throw new Error("CANCELLED");
  };
  let status = await d.status();
  current();
  if (d.barrier.isBlocked()) {
    if (!status.csrfToken || !(await d.resetSession(status.csrfToken)))
      throw new Error("SESSION_RESET_FAILED");
    current();
    // Reset deletes the old session even when remote revocation is unconfirmed.
    // Start must use a newly bootstrapped, empty browser session and fresh CSRF.
    status = await d.status();
    current();
  }
  if (!status.enabled || !status.csrfToken)
    throw new Error("ROOM_AUTH_UNAVAILABLE");
  const url = await d.start(status.csrfToken);
  current();
  d.barrier.explicitConnect();
  return url;
}
export class AccessGeneration {
  private all = 0;
  private projects = new Map<string, number>();
  capture(project: string) {
    return `${this.all}:${this.projects.get(project) ?? 0}`;
  }
  clear(project?: string) {
    if (project)
      this.projects.set(project, (this.projects.get(project) ?? 0) + 1);
    else this.all++;
  }
  matches(project: string, captured: string) {
    return this.capture(project) === captured;
  }
}
export function isUserGrantDenial(status: number, code?: string) {
  return (
    [401, 403, 404].includes(status) &&
    code !== "INVALID_INTEGRATION_CREDENTIAL"
  );
}
export function consumeAuthOutcome(href: string) {
  const url = new URL(href);
  const values = url.searchParams.getAll("archidocAuth");
  url.searchParams.delete("archidocAuth");
  // Defensive removal: never expose raw callback credentials in app UI.
  url.searchParams.delete("code");
  url.searchParams.delete("state");
  const outcome =
    values.length === 1 && ["connected", "denied", "failed"].includes(values[0])
      ? values[0]
      : undefined;
  return { outcome, cleanUrl: url.pathname + url.search + url.hash };
}
