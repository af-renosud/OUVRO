---
name: Plan changes intake
description: Modification de plan capture → ARCHIDOC /api/ouvro/plan-changes; deployment status and retry rules.
---

As of 2026-11-26 ARCHIDOC answered an empty-body probe of `/api/ouvro/plan-changes` with an HTML "Cannot POST" 404, so the route was not yet deployed. OUVRO maps that to ENDPOINT_NOT_LIVE (503) and keeps captures queued.

**Why:** Same situation as project notes; a missing route must not be reported as PROJECT_NOT_FOUND or exhaust retries.

**How to apply:** Re-probe with an empty JSON body (cannot create a record) before claiming go-live. Queue rules: one localId per capture forever, oldest first, a transient failure blocks later captures, 400/401/404 wait for manual retry, 422 PHOTO_NOT_FOUND re-uploads the named photo (all photos if none named) and resends.
