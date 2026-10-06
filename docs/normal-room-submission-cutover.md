# Normal réserve/défaut submissions: room identification

## Current source status — 6 October 2026

The normal mobile form already selects project rooms and saves the exact
reference and separate manual detail in the existing snag queue. The normal
submission proxy composes `location` and forwards to `POST /api/ouvro/snags`;
it does not forward an invented room ID or change the attachments.

This change adds a preview of that composed location and validates restored
drafts before uploading their attachments. Unresolvable legacy room IDs remain
pending without consuming retry attempts. Wrong-project and overlong locations
fail explicitly without uploading. Existing media persistence, upload URLs and
duplicate keys are unchanged.

Fixture verification: 50 passing tests across normal submission, restored snag
drafts, room parsing/composition, the room endpoint and the production boundary.
This is NOT confirmation of ARCHIDOC production delivery or iPhone acceptance.

## Blocked cutover — not a release instruction

ARCHIDOC's handoff explicitly states that normal snag intake currently checks
the integration key and project existence, not equivalent delegated project
access, and that runtime cleanup has not happened. No agreed normal-flow
authorization contract has replaced this gap.

Consequently, the production boundary, dispatch policy, pilot routes, browser
root routing, consent machinery and deployment settings have NOT been removed
or changed. Normal production submissions have NOT been re-enabled by this
work. Do not turn off pilot flags simply to make the normal endpoints reachable.

The health boundary signal also controls automatic processing in several
existing mobile queues. Before changing it, agree a hold for previously paused
records; opening the server route alone can otherwise release old submissions
on reconnection. Keep the current protections until this is resolved.

## Dependency-checked cleanup inventory

| Area | Retain / cutover requirement |
|---|---|
| Normal form, snag queue, upload proxy, snag proxy | Retain these established paths and their media/duplicate contracts. |
| Room list, shared room parser, room selector, reference composition | Retain; exact reference text plus optional manual detail, maximum 500 UTF-16 units. |
| Browser/native room OAuth, grant storage and project checks | Retain; do not remove these with capture-only consent. |
| `server/oauth/capture-router.ts` | Retire capture status/upload/snags execution only after the normal flow is authorized and cutover agreed. Stale clients must be denied, not routed to a new write path. |
| `server/oauth/capture-page.ts`, `server/templates/capture-pilot/` | Remove new capture/dispatch UI and browser-root interception at cutover; retain a read-only means to inspect locally saved evidence at existing links. |
| Capture-only scope/start/callback handling and config | Remove capture activation and single-record dispatch controls after separating them from shared room authentication and historic stored grants. |
| `server/oauth/pilot-boundary.ts`, client dispatch policy and health signal | Do not simply delete or toggle: require equivalent authorization and a no-drain strategy for existing paused queues. |
| Pilot IndexedDB and media/evidence | Leave intact in the original browser/origin. No migration, replay, storage clearing or failed-record retry. |

The retained photo evidence and earlier investigation remain described in
`docs/single-photo-live-attempt.md`; this work makes no new claim about its
delivery.

## Message to ARCHIDOC

> OUVRO confirms that its normal réserve/défaut form already persists the
> selected exact room reference and submits it through the existing `location`
> field, preserving manual details and all existing media payloads. Fixture tests
> pass for both types, with and without a room. No replacement upload path is
> needed.
>
> Before cutover, please confirm the retained normal upload/submission endpoints'
> user-and-project authorization contract: which existing credential is sent
> where, and how unauthorized projects and media ownership are rejected. Your
> handoff identifies the integration-key-only gap. We have not removed that
> protection or changed production settings.
>
> Once that is agreed and verified, we can coordinate the pilot cleanup without
> releasing old queues or modifying retained photo evidence.

## Finish after authorization readiness

1. Apply only the agreed authorization adaptation on the normal paths; verify
   allowed access and unauthorized-project rejection with controlled fixtures.
2. Confirm no paused normal queues or pilot drafts can dispatch as a side effect
   of routing/flag changes; then perform the coordinated cleanup above.
3. Verify normal UI room selection, reopen, clear, project switch, access loss,
   manual-only location and offline draft recovery. Confirm normal browser and
   native launch routes still work; do not substitute a new browser test screen.
4. Obtain publication and live-test authorization separately. Submit one NEW
   réserve and one NEW défaut through the normal mobile interface. Have ARCHIDOC
   read back each saved location and its actual attachments; a successful
   response alone is not acceptance. Never use the failed pilot record.
