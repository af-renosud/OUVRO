import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import pg from "pg";
import type { OAuthProfile } from "../../shared/archidoc-oauth-profile";

export interface Grant {
  access: string;
  refresh: string;
  subject: string;
  expires: number;
  pilotRoomRecoveryUsed?: boolean;
  captureTestLocalId?: string;
  scope?: string;
  normalWriteConsent?: boolean;
}
export interface Session {
  profile: OAuthProfile;
  policyFingerprint?: string;
  credential: string;
  csrf: string;
  logoutCsrf?: string[];
  expires: number;
  grants: Record<string, Grant>;
  /** Opaque retained pilot evidence, never migrated into normal submissions. */
  captureUploads?: Record<string, Record<string, unknown>>;
  pending?: {
    state: string;
    verifier: string;
    project: string;
    expires: number;
    scope?: string;
    normalWrite?: boolean;
  };
}
export interface LockedStore {
  load(): Promise<Session | undefined>;
  save(session: Session): Promise<void>;
  remove(): Promise<void>;
  rotate(id: string, session: Session): Promise<void>;
}
export interface SessionStore {
  lock<T>(id: string, fn: (store: LockedStore) => Promise<T>): Promise<T>;
}
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** AEAD binds encrypted contents to their hashed session key, preventing row swaps. */
export function seal(value: Session, id: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(value)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
export function unseal(value: string, id: string, key: Buffer): Session {
  const data = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(
    Buffer.concat([
      cipher.update(data.subarray(12, -16)),
      cipher.final(),
    ]).toString(),
  );
}

/**
 * Session-level advisory locks serialize ALL its grants across instances, including
 * refresh, callback rotation and logout. Writes are deliberately AUTOCOMMIT:
 * clearing credentials before a refresh must survive a process crash/network loss.
 */
export class PostgresSessionStore implements SessionStore {
  private pool?: pg.Pool;
  constructor(
    private url: string,
    private key: Buffer,
    private profile: OAuthProfile = "production",
  ) {}
  async lock<T>(
    rawId: string,
    fn: (store: LockedStore) => Promise<T>,
  ): Promise<T> {
    this.pool ??= new pg.Pool({
      connectionString: this.url,
      max: 10,
      connectionTimeoutMillis: 5000,
    });
    const client = await this.pool.connect();
    const id = digest(`${this.profile}:${rawId}`);
    let locked = false;
    let discard = false;
    try {
      await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [
        id,
      ]);
      locked = true;
      const save = async (target: string, session: Session) => {
        await client.query(
          "INSERT INTO ouvro_oauth_sessions(id, payload, expires_at) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=$2, expires_at=$3",
          [target, seal(session, target, this.key), new Date(session.expires)],
        );
      };
      const remove = async () => {
        await client.query("DELETE FROM ouvro_oauth_sessions WHERE id=$1", [
          id,
        ]);
      };
      return await fn({
        load: async () => {
          const result = await client.query(
            "SELECT payload FROM ouvro_oauth_sessions WHERE id=$1 AND expires_at > now()",
            [id],
          );
          return result.rows[0]
            ? unseal(result.rows[0].payload, id, this.key)
            : undefined;
        },
        save: (session) => save(id, session),
        remove,
        rotate: async (newId, session) => {
          // Delete first: a failed write never leaves the old authenticated session valid.
          await remove();
          await save(digest(`${this.profile}:${newId}`), session);
        },
      });
    } finally {
      if (locked) {
        try {
          await client.query(
            "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
            [id],
          );
        } catch {
          discard = true;
        }
      }
      client.release(discard || !locked);
    }
  }
}
