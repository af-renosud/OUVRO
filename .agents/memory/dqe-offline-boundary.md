---
name: Offline DQE access boundary
description: Native offline DQE must not bypass the production web pilot restriction.
---

Keep production web authorization checks separate from native offline DQE availability.

**Why:** The existing web pilot gate requires a successful server health authorization check. A failed check must not turn into permission to read previously cached project data. Native onsite browsing is the intended offline use case.

**How to apply:** Do not enable production web cache hydration without an explicit access/retention policy. Network errors may preserve native snapshots, but confirmed access denial must not be treated as an ordinary offline fallback.

Offline availability includes the entry route, not just the destination screen.

**Why:** A durable detail snapshot alone is unreachable after restart when the project list and asset hub both depend on network reads. Also, React Query replaces errors on retries while retaining prior data; a current-error-only authorization guard can expose a denied snapshot again.

**How to apply:** Verify navigation from a cold-start home screen. Latch confirmed access denial until an authorized fetch succeeds and remove retained query data, rather than relying on the latest request's error.

Saved DQEs must be an explicitly opened view, never an automatic replacement for Projects during loading or errors. Returning to Projects must retry the online list.

**Why:** On 2026-10-29 the user mistook the saved-DQE view for lost/replaced projects and confirmed that a separate explicit view is required.

**How to apply:** Keep the saved-copy entry reachable offline, but preserve the normal Projects loading/error states until the user deliberately opens saved DQEs.
