---
name: Cross-queue durable hand-off
description: Duplicate-safety rules when one offline queue creates a record in another (e.g. voice command → task/snag/note)
---

Any pipeline that creates a record in one offline queue from an item in another must be idempotent across crashes and storage failures.

**Why:** a crash between target commit and source removal otherwise re-executes and duplicates the record, and lenient (error-swallowing) saves silently drop state or leave half-finalized targets.

**How to apply:**
- Store a provenance field on the created record and reconcile at startup by provenance — never blindly re-execute anything interrupted mid-processing or after execution started.
- Persist claims and pre-execution markers strictly (rethrowing save) before creating the target; strict target adds must roll back partial state before rethrowing.
- Create the target in ONE atomic durable write (no lenient follow-up updates to finalize it).
- Remove source metadata strictly before deleting its media file; on cleanup failure, park the item as non-executable (delete-only), not retryable.
- Manual and background paths need an atomic persisted claim so only one can execute.
