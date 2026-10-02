// Memory-only, identity-scoped snapshots. Never a project-only persisted fallback.
export class RoomAccessCache<T> {
  private entries = new Map<
    string,
    { value: T; expiresAt: number; cachedAt: string }
  >();
  private key(subject: string, project: string) {
    return JSON.stringify([subject, project]);
  }
  set(
    subject: string,
    project: string,
    value: T,
    expiresAt: number,
    now: number,
  ) {
    this.entries.set(this.key(subject, project), {
      value,
      expiresAt,
      cachedAt: new Date(now).toISOString(),
    });
  }
  offline(
    subject: string,
    project: string,
    now: number,
    networkOffline: boolean,
  ) {
    const key = this.key(subject, project),
      entry = this.entries.get(key);
    if (entry && entry.expiresAt <= now) this.entries.delete(key);
    return networkOffline && entry && entry.expiresAt > now ? entry : undefined;
  }
  clear(project?: string) {
    if (!project) this.entries.clear();
    else
      for (const key of this.entries.keys())
        if (JSON.parse(key)[1] === project) this.entries.delete(key);
  }
}
