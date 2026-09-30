---
name: Production web pilot identity boundary
description: Approved simplification of pilot identity and separate production approvals.
---

The web pilot authenticates the approved ARCHIDOC subject and project, not a separate OUVRO account. Do not add an independent OUVRO login as a pilot prerequisite.

**Why:** On 2026-09-30 the user explicitly simplified the scope after confirming OUVRO has no independent login. OAuth initiation is not proof of account identity; identity is established by authenticated introspection after exchange.

**How to apply:** Preserve the default-disabled server restriction and development/native separation. Development implementation approval does not authorize production schema changes, publishing or activation. The eventual pilot covers connect, room reads, disconnect and reconnect only; captures require separate approval. Retrieve actual identifiers from the approved handoff, never from memory.