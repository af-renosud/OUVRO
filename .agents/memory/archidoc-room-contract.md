---
name: Unconfirmed ARCHIDOC room contract
description: Safety rules for completing the project-room catalogue and snag-room handoff.
---

Do not enable ARCHIDOC room reads or room-bearing snag forwarding from assumptions. Preserve the existing free-text `location` path until the upstream room contract is confirmed.

**Why:** The available ARCHIDOC snag contract explicitly describes `location` as free text and contains no project-room endpoint or canonical room submission field. A server-held Bearer key also makes an enabled room proxy privileged, so caller and project authorization must exist before activation.

**How to apply:** Require a confirmed list endpoint, response ID/reference/name fields, exact snag field, and project-access rules. Keep unconfirmed room captures retryable without consuming their retry budget, and never let a configurable field overwrite required snag payload keys.