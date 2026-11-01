---
name: Fixtures and fittings scope
description: Intended replacement for the Fiches screen and pending ARCHIDOC contract.
---
The owner wants Fiches to become F&F, connected to the project's fixtures and fittings so users can view the information on site, rather than browse generic DQE archive attachments.

**Why:** The existing attachment filenames provide insufficient context for field use.

**How to apply:** Use ARCHIDOC's dedicated read-only F&F contract, not archive attachments or DQE items. The agreed dataset is all active items including drafts/unconfirmed choices, with separate status labels and no editing actions.

F&F browsing must be find-first like DQE. Detail pages should prioritise technical sheets near the top, with secondary record fields behind labelled expandable sections.

**Why:** The user says technical sheets are the most useful information on a building site; a long scrolling record hides those actions.

**How to apply:** Preserve quick document access in future redesigns. Where the contract only identifies generic attachments, do not claim they are all technical sheets.

Primary product photos must remain visible in F&F result lists and near the top
of item details, not only inside a collapsed photo section.

**Why:** The owner identifies fixtures visually before reading descriptions and
reported that the find-first redesign removed this essential onsite reference.

**How to apply:** Preserve visible actual item photos alongside quick document
access. Clearly identify missing photos rather than using unrelated imagery.

Verify upstream publication separately from OUVRO publication and the installed phone build. An upstream development restart is not evidence of production readiness.

**Why:** ARCHIDOC's live F&F endpoint and managed files became available while OUVRO's live proxy routes still returned 404. Check each layer rather than treating a working upstream as a completed mobile release.

Audit follow-up is intended to apply to individual F&F elements, not to the entire F&F modal or collection.

**Why:** The owner explicitly stated that collection-wide tracking is not how the audit is supposed to function.

**How to apply:** When investigating audit controls, distinguish the ARCHIDOC management UI from OUVRO's read-only viewer. Establish the checkbox's actual saved entity before proposing a change.
