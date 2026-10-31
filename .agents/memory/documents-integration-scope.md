---
name: Documents integration scope
description: Product boundaries from the ARCHIDOC Documents Loi MOP handoff.
---

Extend the existing Documents experience for general and Loi MOP documents, without creating another workflow or authentication system. Contractor team capture remains abandoned.

**Why:** The user's ARCHIDOC handoff explicitly restricts this work to the existing screen and integration.

**How to apply:** Preserve existing server-side credentials and unrelated Plans & Dessins behavior. Treat ARCHIDOC's grouping catalog as authoritative, including repeated file membership, rather than inferring groups from filenames or phase categories.

Report implementation, local tests, and published ARCHIDOC verification separately.

**Why:** The handoff states ARCHIDOC's changes were locally tested but not yet published; local fixtures cannot establish end-to-end readiness or physical-iPhone behavior.

**How to apply:** Coordinate upstream publication before live acceptance. Native delivery requires its own build/distribution step; a backend publication does not update installed apps.
