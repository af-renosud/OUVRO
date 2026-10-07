# Normal room-labelled submissions — current operating guidance

The owner accepted the normal réserve/défaut workflow on 7 October 2026.
Both classifications, exact room text, stored photos and the corrected Queue ID
were verified. Do not generate more production submissions for acceptance.

## Supported workflow

Use the normal OUVRO mobile form. Room selection is optional; its reference and
optional manual detail are saved as location text, not as a structured room link.
Keep the established upload transport, media payloads and duplicate protection.
Authorization uses the user's OAuth bearer token and the server-only integration
key, with fresh normal-write consent and current account/project checks.

## Retirement and retained safeguards

- Photo-pilot entry pages, asset URLs, API paths and consent-start URLs return
  410. They must not execute, migrate or send historical drafts.
- The read-only project authorization page is still an OAuth return destination.
  It is not the retired photo-submission pilot.
- Stored pilot markers and opaque upload evidence remain for compatibility and
  to prevent old consent from authorizing normal submissions.
- Old pilot environment switches are not write authorization. Their remaining
  boundary checks are deny-only compatibility safeguards.
- Unrelated workflows and historical queues stay blocked. Never use Sync All
  as part of cleanup.
- Failed delegated records need reconciliation, not automatic replay.
- Development-only diagnostics are separate from the production photo pilot.

## Publication

The owner confirmed ARCHIDOC's cleanup publication, then OUVRO's publication.
On 7 October 2026, OUVRO's deployment metadata reported a successful build;
read-only checks returned 200 at the app root and 410 at both retired pages,
the retired status API and the old capture-consent entry. This confirms retirement
availability, not broader workflow permission or new media acceptance.

For future coordinated changes, source readiness is not publication evidence:
confirm the upstream release first, then the matching OUVRO release, and verify
only affected behavior. Do not repeat the accepted live submissions.

The older photo-pilot and cutover documents are historical evidence, not current
activation instructions. Do not apply their flags, retry procedures or endpoints.

For the mandatory reuse-first briefing and diagnostic lessons, see
[Room integration: lessons](room-integration-lessons.md).
