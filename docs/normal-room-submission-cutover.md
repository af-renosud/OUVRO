# Normal réserve/défaut submissions: room identification

> Historical cutover record, superseded on 7 October 2026. Do not follow the
> activation/retirement checklist below. See [current guidance](normal-submissions-current.md).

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
ouvro:captures:write consent. Its latest handoff reports development enforcement
and local tests ready, but production is not cleared for activation.

Connected development source (default-off, not activated):
- An authorizer using existing token introspection and encrypted browser
  sessions, browser CSRF checks and native Bearer credentials. It requires an
  explicit readiness callback and accepts only the retained write paths.
- Optional authorization hooks in the existing upload and snag router factories.
  The application selects delegated handlers when the switch is enabled or
  delegated headers are present. A denial never falls back to integration-only
  forwarding; requests with delegated headers are refused while disabled.
- Forwarding carries the exact project and existing client-version header,
  uses the token subject for capturedBy, and keeps attachment/location payloads.
- An opt-in upload-request argument carries projectId and user authorization or
  browser CSRF headers. New authorized snags use it; annotation callers remain
  unchanged and their legacy queue stays held during the normal-write phase.
  Direct storage PUTs still receive only their existing media headers.

Verification uses fake OAuth/storage responses, not live credentials or uploads.
It covers readiness refusal, native and browser credentials, explicit scope,
expiry/revocation/project/client/audience rejection, browser CSRF, upstream
rejection without fallback, both snag types, identity replacement, unchanged
legacy routing and credential-free storage PUT.

The normal consent UI, scope lifecycle, snag callers and old-queue hold are now
connected. Still required for release: coordinated upstream publication and
activation, the specific pilot restriction adjustment, mobile acceptance and
subsequent dependency-safe cleanup. Wider annotation/observation metadata
workflows remain held rather than being implicitly authorized by upload consent.
This is not a completed cutover or an end-to-end acceptance result.

The original handoff identified integration-key-only authorization. The latest
handoff reports that gap addressed in development, not verified in production.

Consequently, the production boundary, dispatch policy, pilot routes, browser
root routing and deployment settings have NOT been removed.
Normal consent is distinct from retained pilot consent. Normal production
submissions have NOT been re-enabled by this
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

> OUVRO has connected the existing normal form, fresh consent and normal
> upload/submission routes behind a separate default-off switch. Local tests
> cover normal versus pilot consent, native scope renewal, delegated denial and
> preservation of old queues. No production activation or live submission occurred.
>
> We acknowledge your development readiness. Before live acceptance, please
> identify the exact remaining approved-project pilot restriction, its narrowly
> scoped adjustment, and the publication/activation order on ARCHIDOC.
> Production readiness and separate authorization for the two new submissions
> are still required. Do not replay old records.

## Development wiring and remaining limits

- `ARCHIDOC_NORMAL_WRITES_ENABLED` is default-off and has not been set by this
  work. It gates retained write authorization. The independent default-off
  `ARCHIDOC_NORMAL_CONSENT_ENABLED` allows fresh consent before delivery activation;
  consent-only mode does not enroll captures for later automatic dispatch.
- The BFF's retained snag route is `/api/snags/submit`; its upstream remains
  `/api/ouvro/snags`. Only that POST and the existing upload POSTs are selected
  ahead of the legacy boundary; unrelated routes remain protected.
- Fresh browser consent is explicitly distinguished from single-test grants.
  Native device consent preserves its requested scope through polling/refresh.
- Only new captures saved in the normal form with verified write consent receive
  the user binding needed to use the normal route. Existing records are not
  upgraded by login, retry, restore or project assignment.
- The health signal keeps legacy queues held while normal writes are enabled,
  including in development. Do not clear the pilot switches during this phase.
- Shared upload authorization supports the field-observation route. Annotation,
  DQE and observation queues retain their existing hold: this is NOT a claim
  that their full metadata/archive flows have been authorized or tested under
  the new contract. Their unchanged callers must not be released as a side effect.
- Pilot removal, browser root routing, broader shared-consumer cutover and live
  mobile acceptance remain unfinished. This is not a completed release.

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
