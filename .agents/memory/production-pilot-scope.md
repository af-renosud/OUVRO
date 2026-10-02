---
name: Production web pilot identity boundary
description: Approved simplification of pilot identity and separate production approvals.
---

The web pilot authenticates the approved ARCHIDOC subject and project, not a separate OUVRO account. Do not add an independent OUVRO login as a pilot prerequisite.

**Why:** On 2026-09-30 the user explicitly simplified the scope after confirming OUVRO has no independent login. OAuth initiation is not proof of account identity; identity is established by authenticated introspection after exchange.

**How to apply:** Preserve the default-disabled server restriction and development/native separation. Development implementation approval does not authorize production schema changes, publishing or activation. The eventual pilot covers connect, room reads, disconnect and reconnect only; captures require separate approval. Retrieve actual identifiers from the approved handoff, never from memory.

The owner-approved normal live-app scope now includes capture submissions, still restricted to the existing approved account and project.

**Why:** On 2026-10-02, after confirming production room labels, the owner explicitly selected “Include capture submissions” with the understanding that live testing creates real ARCHIDOC records.

**How to apply:** Prepare scoped capture access rather than removing all production restrictions. This does not establish that room-read OAuth scope authorizes writes, approve unrestricted users/projects, or authorize agent-generated production test records. Publication remains a separate user action.