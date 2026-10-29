// Opaque OAuth credentials. This module has no platform dependencies.
import {
  NORMAL_WRITE_SCOPE,
  ROOM_READ_SCOPE,
  hasNormalWriteScope,
} from "../../shared/normal-write-policy";
import {
  ARCHIDOC_ISSUER,
  oauthOrigin,
  validateDiscovery,
  type OAuthProfile,
} from "../../shared/archidoc-oauth-profile";
export const ISSUER = ARCHIDOC_ISSUER;
const CLIENT = "ouvro-expo-go";
export type Status = {
  enabled: boolean;
  connected: boolean;
  subject?: string;
  projectId?: string;
  expiresAt?: number;
  csrfToken?: string;
  normalWritesEnabled?: boolean;
  normalConsentEnabled?: boolean;
  writeConnected?: boolean;
};
export type Grant = {
  access_token: string;
  refresh_token: string;
  subject: string;
  projectId: string;
  expiresAt: number;
  scope?: string;
};
export type Device = {
  device_code: string;
  user_code: string;
  url: string;
  expiresAt: number;
  interval: number;
  nextAt: number;
  scope?: string;
};
export class OAuthError extends Error {
  constructor(
    public code: string,
    public status = 0,
    public retryAfter = 0,
  ) {
    super(code);
  }
}
export interface OAuthDependencies {
  profile?: OAuthProfile;
  fetch: typeof fetch;
  base: () => string;
  now: () => number;
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
  clear: () => Promise<void>;
  invalidate: (project?: string, renewal?: boolean) => void;
}
export function trustedBrowserUrl(
  value: unknown,
  path: "/oauth/device" | "/oauth/authorize",
  profile: OAuthProfile = "production",
): string {
  if (typeof value !== "string")
    throw new OAuthError("UNTRUSTED_VERIFICATION_URL");
  const url = new URL(value);
  if (
    url.origin !== oauthOrigin(profile) ||
    url.pathname !== path ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new OAuthError("UNTRUSTED_VERIFICATION_URL");
  const keys = [...url.searchParams.keys()];
  if (
    new Set(keys).size !== keys.length ||
    (path === "/oauth/device" && keys.some((k) => k !== "user_code"))
  )
    throw new OAuthError("UNTRUSTED_VERIFICATION_URL");
  return url.href;
}
export class NativeOAuth {
  private get profile(): OAuthProfile {
    return this.d.profile || "production";
  }
  private get origin() {
    return oauthOrigin(this.profile);
  }
  private discovery?: Promise<void>;
  private ensureDiscovery(): Promise<void> {
    return (this.discovery ??= (async () => {
      try {
        const res = await this.d.fetch(
          `${this.origin}/.well-known/oauth-authorization-server`,
          { redirect: "error" },
        );
        if (!res.ok || Number(res.headers.get("content-length")) > 65536)
          throw Error();
        const text = await res.text();
        if (text.length > 65536) throw Error();
        validateDiscovery(JSON.parse(text), this.profile);
      } catch {
        throw new OAuthError("OAUTH_DISCOVERY_INVALID");
      }
    })());
  }
  private grants: Record<string, Grant> = {};
  private loaded = false;
  private epoch = 0;
  private blocked = false;
  private accountSubject?: string;
  private rotating = new Map<string, Grant>();
  private writes: Promise<unknown> = Promise.resolve();
  private refreshes = new Map<string, Promise<Grant>>();
  private generations = new Map<string, number>();
  private generation(project: string) {
    return this.generations.get(project) ?? 0;
  }
  private current(project: string, epoch: number, generation: number) {
    if (epoch !== this.epoch || generation !== this.generation(project))
      throw new OAuthError("CANCELLED");
  }
  private device?: Device;
  private polling = false;
  private deviceProject?: string;
  constructor(private d: OAuthDependencies) {}
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writes.then(fn, fn);
    this.writes = next.catch(() => {});
    return next;
  }
  async load() {
    await this.serial(async () => {
      if (this.blocked) throw new OAuthError("SECURE_STORAGE_UNAVAILABLE");
      if (this.loaded) return;
      try {
        const raw = await this.d.read();
        const container = raw
          ? JSON.parse(raw)
          : { profile: this.profile, grants: {} };
        if (
          !container ||
          container.profile !== this.profile ||
          !container.grants
        )
          throw Error();
        const parsed = container.grants;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          throw Error();
        const subjects = new Set<string>();
        for (const [key, g] of Object.entries(parsed) as [string, Grant][]) {
          if (
            !g ||
            g.projectId !== key ||
            !g.subject ||
            !g.access_token ||
            !g.refresh_token ||
            !Number.isFinite(g.expiresAt)
          )
            throw Error();
          subjects.add(g.subject);
        }
        if (subjects.size > 1) throw Error();
        this.accountSubject = subjects.values().next().value;
        this.grants = parsed;
        this.loaded = true;
      } catch {
        this.blocked = true;
        throw new OAuthError("SECURE_STORAGE_UNAVAILABLE");
      }
    });
  }
  private async persist(
    project: string,
    grant: Grant | undefined,
    epoch: number,
    generation = this.generation(project),
  ) {
    return this.serial(async () => {
      this.current(project, epoch, generation);
      const next = { ...this.grants };
      if (grant) {
        if (this.accountSubject && this.accountSubject !== grant.subject)
          throw new OAuthError("DISCONNECT_OTHER_ACCOUNT_FIRST");
        if (Object.values(next).some((g) => g.subject !== grant.subject))
          throw new OAuthError("DISCONNECT_OTHER_ACCOUNT_FIRST");
        next[project] = grant;
      } else delete next[project];
      try {
        await this.d.write(
          JSON.stringify({ profile: this.profile, grants: next }),
        );
        this.current(project, epoch, generation);
        this.grants = next;
        if (grant) this.accountSubject = grant.subject;
      } catch (error) {
        if (error instanceof OAuthError && error.code === "CANCELLED") {
          // A write can finish after cancellation. Compensate durably while still
          // holding the storage lock, so a fresh process cannot load that grant.
          const compensated = { ...next };
          delete compensated[project];
          try {
            await this.d.write(
              JSON.stringify({ profile: this.profile, grants: compensated }),
            );
            this.grants = compensated;
            this.d.invalidate(project);
          } catch {
            this.grants = {};
            this.blocked = true;
            this.d.invalidate();
            try {
              await this.d.clear();
            } catch {
              /* fail closed; report erase uncertainty */
            }
            throw new OAuthError("SECURE_STORAGE_COMPENSATION_FAILED");
          }
          throw error;
        }
        this.grants = {};
        this.d.invalidate();
        if (error instanceof OAuthError) throw error;
        this.blocked = true;
        try {
          await this.d.clear();
        } catch {
          /* blocked until explicit successful logout */
        }
        throw new OAuthError("SECURE_STORAGE_UNAVAILABLE");
      }
    });
  }
  private async form(path: string, fields: Record<string, string>) {
    await this.ensureDiscovery();
    let res: Response;
    try {
      res = await this.d.fetch(`${this.origin}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: CLIENT, ...fields }).toString(),
      });
    } catch {
      throw new OAuthError("NETWORK_UNCERTAIN");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new OAuthError(
        typeof body.error === "string" ? body.error : "OAUTH_FAILED",
        res.status,
        /^\d+$/.test(res.headers.get("Retry-After") || "")
          ? Number(res.headers.get("Retry-After")) * 1000
          : 0,
      );
    return body;
  }
  async status(project: string, token?: string): Promise<Status> {
    const url = new URL("/api/auth/archidoc/status", this.d.base());
    url.searchParams.set("projectId", project);
    let res: Response;
    try {
      res = await this.d.fetch(url.toString(), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "omit",
      });
    } catch {
      throw new OAuthError("NETWORK_OFFLINE");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new OAuthError(
        typeof body.error === "string" ? body.error : "STATUS_FAILED",
        res.status,
      );
    return {
      ...body,
      normalWritesEnabled:
        body.normalWritesEnabled === true ||
        res.headers.get("X-Ouvro-Normal-Writes") === "true",
      normalConsentEnabled:
        body.normalConsentEnabled === true ||
        res.headers.get("X-Ouvro-Normal-Consent") === "true",
    };
  }
  private async accept(
    project: string,
    body: any,
    epoch: number,
    generation = this.generation(project),
    expectedSubject?: string,
    expectedScope = ROOM_READ_SCOPE,
  ): Promise<Grant> {
    this.current(project, epoch, generation);
    if (
      typeof body.access_token !== "string" ||
      !body.access_token ||
      typeof body.refresh_token !== "string" ||
      !body.refresh_token ||
      body.token_type?.toLowerCase() !== "bearer" ||
      (expectedScope === NORMAL_WRITE_SCOPE
        ? !hasNormalWriteScope(body.scope)
        : body.scope !== ROOM_READ_SCOPE) ||
      !Number.isFinite(body.expires_in) ||
      body.expires_in <= 0
    )
      throw new OAuthError("INVALID_TOKEN_RESPONSE");
    const status = await this.status(project, body.access_token);
    this.current(project, epoch, generation);
    if (
      !status.enabled ||
      !status.connected ||
      (expectedScope === NORMAL_WRITE_SCOPE && !status.writeConnected) ||
      status.projectId !== project ||
      !status.subject ||
      !Number.isFinite(status.expiresAt) ||
      status.expiresAt! <= this.d.now()
    )
      throw new OAuthError("IDENTITY_NOT_VERIFIED");
    if (expectedSubject && expectedSubject !== status.subject)
      throw new OAuthError("IDENTITY_CHANGED");
    const grant: Grant = {
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      projectId: project,
      subject: status.subject,
      scope: body.scope,
      expiresAt: Math.min(
        status.expiresAt!,
        this.d.now() + body.expires_in * 1000,
      ),
    };
    await this.persist(project, grant, epoch, generation);
    return grant;
  }
  async begin(project: string, writeConsent = false): Promise<Device> {
    this.cancel();
    await this.load();
    const epoch = this.epoch;
    const status = await this.status(project);
    if (!status.enabled) throw new OAuthError("ROOM_AUTH_UNAVAILABLE");
    if (writeConsent && !status.normalConsentEnabled)
      throw new OAuthError("NORMAL_CONSENT_NOT_READY");
    if (epoch !== this.epoch) throw new OAuthError("CANCELLED");
    const b = await this.form("/oauth/device_authorization", {
      scope: writeConsent ? NORMAL_WRITE_SCOPE : ROOM_READ_SCOPE,
      resource: `${ISSUER}/api/ouvro`,
      project_id: project,
    });
    if (epoch !== this.epoch) throw new OAuthError("CANCELLED");
    if (
      typeof b.device_code !== "string" ||
      !b.device_code ||
      typeof b.user_code !== "string" ||
      !b.user_code ||
      !Number.isFinite(b.expires_in) ||
      b.expires_in <= 0 ||
      b.expires_in > 600 ||
      (b.interval !== undefined &&
        (!Number.isFinite(b.interval) || b.interval < 0))
    )
      throw new OAuthError("INVALID_DEVICE_RESPONSE");
    trustedBrowserUrl(b.verification_uri, "/oauth/device", this.profile);
    const url = trustedBrowserUrl(
      b.verification_uri_complete || b.verification_uri,
      "/oauth/device",
      this.profile,
    );
    if (
      b.verification_uri_complete &&
      new URL(url).searchParams.get("user_code") !== b.user_code
    )
      throw new OAuthError("INVALID_DEVICE_RESPONSE");
    const interval = Math.max(5000, (b.interval ?? 5) * 1000);
    this.deviceProject = project;
    this.device = {
      scope: writeConsent ? NORMAL_WRITE_SCOPE : ROOM_READ_SCOPE,
      device_code: b.device_code,
      user_code: b.user_code,
      url,
      interval,
      nextAt: this.d.now() + interval,
      expiresAt: this.d.now() + b.expires_in * 1000,
    };
    return this.device;
  }
  cancel() {
    this.epoch++;
    this.device = undefined;
    this.deviceProject = undefined;
  }
  // Caller ticks only in foreground; nextAt survives backgrounding. No overlapping exchanges.
  async poll(active: boolean): Promise<Grant | undefined> {
    const device = this.device;
    if (!device || this.polling) return;
    if (this.d.now() >= device.expiresAt) {
      this.cancel();
      throw new OAuthError("expired_token");
    }
    if (!active || this.d.now() < device.nextAt) return;
    this.polling = true;
    const epoch = this.epoch,
      project = this.deviceProject!,
      generation = this.generation(project);
    let tokenResponseReceived = false;
    try {
      const body = await this.form("/oauth/token", {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: device.device_code,
      });
      if (epoch !== this.epoch) throw new OAuthError("CANCELLED");
      tokenResponseReceived = true;
      // A successful exchange consumes the code. Verification/storage failures
      // must never send it to the token endpoint a second time.
      this.device = undefined;
      this.deviceProject = undefined;
      const grant = await this.accept(
        project,
        body,
        epoch,
        generation,
        undefined,
        device.scope,
      );
      return grant;
    } catch (e) {
      if (epoch !== this.epoch) throw new OAuthError("CANCELLED");
      if (
        !tokenResponseReceived &&
        e instanceof OAuthError &&
        ["authorization_pending", "slow_down", "rate_limited"].includes(e.code)
      ) {
        if (e.code === "slow_down") device.interval += 5000;
        device.nextAt = this.d.now() + Math.max(device.interval, e.retryAfter);
        return;
      }
      this.cancel();
      if (
        !tokenResponseReceived &&
        e instanceof OAuthError &&
        ["NETWORK_UNCERTAIN", "temporarily_unavailable"].includes(e.code)
      )
        throw new OAuthError("DEVICE_EXCHANGE_UNCERTAIN");
      throw e;
    } finally {
      this.polling = false;
    }
  }
  async grant(project: string): Promise<Grant | undefined> {
    await this.load();
    return this.grants[project];
  }
  async forget(project: string) {
    this.generations.set(project, this.generation(project) + 1);
    this.d.invalidate(project);
    await this.persist(project, undefined, this.epoch);
  }
  refresh(project: string): Promise<Grant> {
    const existing = this.refreshes.get(project);
    if (existing) return existing;
    const promise = this.doRefresh(project).finally(() =>
      this.refreshes.delete(project),
    );
    this.refreshes.set(project, promise);
    return promise;
  }
  private async doRefresh(project: string): Promise<Grant> {
    await this.load();
    const epoch = this.epoch,
      generation = this.generation(project),
      old = this.grants[project];
    if (!old) throw new OAuthError("LOGIN_REQUIRED");
    this.d.invalidate(project, true);
    try {
      if (!(await this.status(project)).enabled)
        throw new OAuthError("ROOM_AUTH_UNAVAILABLE");
      this.current(project, epoch, generation);
      // Crash-safe rotation: erase the spent candidate durably BEFORE exchange.
      // The old credential exists only in this stack frame from here onward.
      await this.persist(project, undefined, epoch, generation);
      this.current(project, epoch, generation);
      this.rotating.set(project, old);
      const body = await this.form("/oauth/token", {
        grant_type: "refresh_token",
        refresh_token: old.refresh_token,
      });
      const grant = await this.accept(
        project,
        body,
        epoch,
        generation,
        old.subject,
        hasNormalWriteScope(old.scope) ? NORMAL_WRITE_SCOPE : ROOM_READ_SCOPE,
      );
      return grant;
    } catch (e) {
      if (epoch === this.epoch && generation === this.generation(project))
        await this.forget(project);
      throw e;
    } finally {
      this.rotating.delete(project);
    }
  }
  async logout(): Promise<boolean> {
    this.cancel();
    this.d.invalidate();
    // Read before clearing so every persisted local grant is included.
    let grants: Grant[] = [];
    try {
      await this.load();
      grants = [...Object.values(this.grants), ...this.rotating.values()];
    } catch {
      /* still attempt secure erase */
    }
    this.grants = {};
    this.accountSubject = undefined;
    await this.serial(async () => {
      try {
        await this.d.clear();
        this.grants = {};
        this.accountSubject = undefined;
        this.loaded = true;
        this.blocked = false;
      } catch {
        this.blocked = true;
        throw new OAuthError("SECURE_STORAGE_CLEAR_FAILED");
      }
    });
    const results = await Promise.all(
      grants.map(async (g) => {
        try {
          await this.ensureDiscovery();
          const res = await this.d.fetch(`${this.origin}/oauth/revoke`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: CLIENT,
              token: g.refresh_token,
              token_type_hint: "refresh_token",
            }).toString(),
          });
          return res.ok;
        } catch {
          return false;
        }
      }),
    );
    return results.every(Boolean);
  }
}
