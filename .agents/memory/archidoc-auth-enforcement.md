---
name: ARCHIDOC Bearer auth is enforced on ALL intake endpoints
description: ARCHIDOC rejects any unauthenticated request; every server-side call must carry Bearer OUVRO_API_KEY
---

ARCHIDOC enforces `Authorization: Bearer ${OUVRO_API_KEY}` on all intake
endpoints (field-observations, upload-url, download-url, assets, tasks) —
enforcement started ~2026-07-16 after their security refactor. Before that,
some endpoints silently accepted unauthenticated requests, which masked
missing-auth bugs on our side.

**Why:** Production sync broke for a full day with generic 401s; the failure
was misdiagnosed twice as a stale/rotated key because the endpoints "used to
work". The real cause was our shared `archidocJsonPost` helper sending no
Authorization header at all.

**How to apply:**
- Any new server→ARCHIDOC call must go through a path that attaches the
  Bearer key. `archidocJsonPost` now does this centrally and fail-closes
  (500, no outbound request) in production if the key is missing.
- When debugging ARCHIDOC 401s: first check whether the header is actually
  being sent (curl the upstream with the workspace key), before suspecting
  key rotation or deployment-secret staleness.
- A "works with my curl but 401 from prod server" split usually means the
  server code path omits the header, not that the key differs.
