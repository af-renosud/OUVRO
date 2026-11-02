---
name: Plan category contract
description: Product and rollout constraints agreed for ARCHIDOC plan categories.
---

ARCHIDOC owns plan classification; OUVRO must not infer it from filenames or merge identically named categories. Unmatched archive files and retired-category files must remain accessible.

**Why:** The supplied ARCHIDOC handoff says assignments use storage identity, not filenames, and retirement is not a file visibility permission. The user explicitly reaffirmed preserving the existing authenticated archive and download contract.

**How to apply:** Treat category additions as backward-compatible metadata, not a new authentication or archive-category system. Keep older responses usable. ARCHIDOC publication and OUVRO native delivery are separate steps; local tests do not establish that live rename/reassignment or physical-device access works.

Keep an explicit All view alongside category filtering and Non classé.

**Why:** The user explicitly requested All as part of the plan-category browsing contract, beyond the optional filters in the ARCHIDOC handoff.

**How to apply:** Category selection must not remove the ability to browse all plans, including unclassified and retired-category files.

Category hierarchy must be recognizable at a glance on a phone, independently of the file titles.

**Why:** The user reported that similar-looking section headings and filenames made onsite navigation difficult; they explicitly identified this as a presentation issue, not a problem with ARCHIDOC's endpoint data.

**How to apply:** Maintain distinct category, subsection, and item treatments across ARCHIDOC lists without changing supplied classification or grouping behavior. Prioritize readable labels and clear group boundaries over decorative changes.
