---
name: Plan changes intake
description: Modification de plan capture → ARCHIDOC /api/ouvro/plan-changes; deployment status, media contract and retry rules.
---

As of 2026-11-26 ARCHIDOC answered an empty-body probe of `/api/ouvro/plan-changes` with an HTML "Cannot POST" 404, so the route was not yet deployed. OUVRO maps that to ENDPOINT_NOT_LIVE (503) and keeps captures queued.

**Why:** Same situation as project notes; a missing route must not be reported as PROJECT_NOT_FOUND or exhaust retries.

**How to apply:** Re-probe with an empty JSON body (cannot create a record) before claiming go-live. Queue rules: one localId per capture forever, oldest first, a transient failure blocks later captures, 400/401/404 wait for manual retry, 422 MEDIA_NOT_FOUND (or legacy PHOTO_NOT_FOUND) re-uploads the named file (all if none named) and resends.

Media contract (owner, 2026-11-27): up to 10 photos/videos sent as `media`; ARCHIDOC still accepts `photos` for old builds, and the OUVRO server still accepts `photos` from clients but always forwards `media`. Images ≤20 MB, videos ≤100 MB; PUT with the file's real Content-Type. A 400 mentioning "larger than" = too big, never auto-retry. Persisted queue items from before videos used `photos` and are migrated on load.
