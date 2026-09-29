---
name: ARCHIDOC room text and access contract
description: Maintainer-confirmed text-only room selection and cross-app authorization constraints.
---

Room selection is a text convenience, not a structured room relationship. Preserve the exact room reference in `location`, optionally followed by additional detail; do not invent stable IDs.

**Why:** On 2026-09-29 the ARCHIDOC maintainer confirmed rooms are mutable reference strings and snag intake discards unknown fields. The coordinated approach deliberately matches ARCHIDOC's text-based localisation rather than adding a database relationship.

**How to apply:** Enforce the upstream 500 UTF-16-code-unit location limit without truncation. Renaming rooms does not rewrite saved text, and duplicate snag retries do not update the original location.

Room reads require both the server Bearer credential and the requesting user's authenticated ARCHIDOC session, or a separately agreed trusted delegation mechanism. Never substitute a shared staff session or blindly forward an OUVRO cookie.

**Why:** The global integration key does not establish individual project access. The maintainer explicitly requires active-user/project checks and user/project-scoped offline snapshots.

**How to apply:** Keep reads disabled until cross-app identity establishment, expiry and logout are coordinated. Clear snapshots on logout or known access loss; do not fall back to cached rooms after authorization rejection. Source implementation is not proof of publication: verify an authorized deployed read before activation.