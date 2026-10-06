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

### Credential preparation after the subsequent ARCHIDOC handoff

ARCHIDOC has now specified user Bearer authorization plus server-only
X-OUVRO-API-Key, projectId on upload authorization, and explicit
ouvro:captures:write consent. It expressly says these checks are NOT implemented
on the retained upstream endpoints yet and tells OUVRO not to switch headers.

Prepared source (not activated):
- An authorizer using existing token introspection and encrypted browser
  sessions, browser CSRF checks and native Bearer credentials. It requires an
  explicit readiness callback and accepts only the two retained write paths.
- Optional authorization hooks in the existing upload and snag router factories.
  Their running singleton instances do not install these hooks, so active
  forwarding is unchanged. A configured hook's denial never falls back to the
  integration-key-only forwarder.
- Forwarding carries the exact project and existing client-version header,
  uses the token subject for capturedBy, and keeps attachment/location payloads.
- An opt-in upload-request argument carries projectId and user authorization or
  browser CSRF headers. Existing snag and annotation callers do not pass it yet.
  Direct storage PUTs still receive only their existing media headers.

Verification uses fake OAuth/storage responses, not live credentials or uploads.
It covers readiness refusal, native and browser credentials, explicit scope,
expiry/revocation/project/client/audience rejection, browser CSRF, upstream
rejection without fallback, both snag types, identity replacement, unchanged
legacy routing and credential-free storage PUT.

Still required before activation: normal mobile/browser write-consent UI and
scope lifecycle, connection of these opt-in hooks/callers, shared annotation and
field-observation authorization compatibility, old-queue hold policy, verified
upstream permission/ownership enforcement, and coordinated pilot cleanup.
This preparation is not a completed cutover or an end-to-end acceptance result.

ARCHIDOC's handoff explicitly states that normal snag intake currently checks
the integration key and project existence, not equivalent delegated project
access, and that runtime cleanup has not happened. The subsequent handoff agrees
the contract above, but its implementation and verification are still outstanding.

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

## Current message to ARCHIDOC

> OUVRO has prepared and fixture-tested opt-in delegated authorization on its
> existing upload and snag routes, using your dual-credential contract. Existing
> media/location payloads and storage PUTs are retained. Nothing is activated.
>
> Please confirm when the retained endpoints enforce the agreed user/project
> write checks, token-derived identity and attachment ownership, with shared
> upload consumers accounted for. We can then finish normal-flow consent and
> coordinate cutover/cleanup. No old queues or retained pilot evidence will be
> replayed or migrated.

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
