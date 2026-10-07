# Room integration: lessons and reuse-first briefing

## What was requested

The owner reported reliable photo, video and audio submissions and wanted an
existing réserve/défaut form to attach the selected room reference to its normal
submission. The accepted result uses optional `location` text, not a new room
relationship. It retains the established form, queue, upload and snag endpoints.

**Conclusion:** the work expanded beyond that small user-facing change. Necessary
permission work became coupled to a separate photo-pilot implementation. That
created additional interfaces, consent states, queues and release dependencies.
Reuse should have been the starting strategy, with departures explained early.

## Evidence and its limits

| Evidence | What it establishes |
|---|---|
| Owner's reports of previously working media submissions | A proven user workflow to preserve; not proof that its old credentials satisfy a new delegated access contract. |
| [Room review](room-labels-review-2026-10-04.md) and [mobile readiness](mobile-room-readiness-2026-10-04.md) | Browser room reads, native authorization and form selection were separate milestones. A browser success did not prove the phone path worked. |
| [Historical cutover](normal-room-submission-cutover.md) | The normal form, persisted selection and established submission route already existed. Reusing them was feasible; access enforcement still needed coordination. |
| ARCHIDOC's 6 October production reports supplied in the conversation | A slow project-list handler and a device endpoint restricted to room-only scope were real upstream blockers. Fixing either did not require another submission UI. |
| ARCHIDOC's token report | Tokens were issued, then a later request failed and the family was revoked. Re-redemption was a plausible explanation, not a proven cause: the later grant type was not logged. |
| ARCHIDOC's failed-upload investigation | A URL was generated but no completed object or snag was found. It did not establish whether receiving the URL or uploading the photo failed. |
| [Accepted normal-flow guidance](normal-submissions-current.md) | Both classifications, room text and readable stored photos were verified through the normal workflow. No repeat live submissions are needed. |

The historical [restricted-photo contract](restricted-photo-pilot.md) records an
explicitly bounded pilot, and intermediate stages were approved. It would be
inaccurate to describe every change as unauthorized. The avoidable strategy issue
was allowing that temporary path to become the route to finishing the normal
mobile feature without keeping the simpler integration and its tradeoffs clear.

There is no reliable time/cost breakdown or complete decision log. We cannot
assign every delay to one cause or claim all authorization work was unnecessary.

## Contributing factors → preventive rules

- **Scope expansion:** a room field accumulated a separate capture system.
  Identify the proven equivalent and smallest delta before implementation.
- **Permission and transport confused:** the shared integration key did not
  establish individual project access. Add required user/project consent checks
  to retained paths; do not infer that media delivery must be replaced.
- **Native/browser mismatch:** browser acceptance masked device-policy gaps.
  Check the actual client's contract before asking the owner to repeat consent.
- **Unclear failure stage:** connection, token storage, room loading, upload and
  record creation were too easily treated as one failure. Collect sanitized
  evidence for the failing stage; never retry an uncertain token exchange or
  submission simply to see whether it works.
- **Release ambiguity:** local tests, publication, activation and acceptance were
  distinct. State which is confirmed, which app must change, and what a proposed
  publication will fix. Exercise the production executable as well as source.
- **Repeated checks and stale guidance:** mark superseded instructions historical.
  Reuse valid verification evidence; stop after two unsuccessful approaches and
  reassess rather than adding another path or asking for another blind publish.

## Briefing before future changes

Use five short lines, not a new planning ceremony:

> **Existing flow:** … (with evidence)  
> **Requested addition:** …  
> **Unchanged:** form / queue / transport / permissions …  
> **Departure:** none, or limitation + simpler alternative + impact …  
> **Verification:** smallest check of the changed behavior …

Obtain informed owner approval before a parallel workflow, new queue, alternate
consent mechanism or broad migration. Approval must include why reuse is
insufficient—not merely a request to approve the desired feature.

These rules never weaken authorization, silently upgrade read consent, release
old queues, discard evidence or authorize live tests. Current operating guidance
overrides historical pilot instructions; unexplained conflicts must be resolved
before coding.
