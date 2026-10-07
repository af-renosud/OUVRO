# Restricted photo pilot — local implementation

> Historical implementation record only. The photo-pilot routes and consent
> entry are retired. Do not activate them or dispatch retained drafts.
> See [current guidance](normal-submissions-current.md).

This is implementation documentation, not publication or live-write approval.
ARCHIDOC's supplied replacement contract was local/unpublished at handoff.

## Release surface

The opt-in browser entry is `/capture-pilot`. In production, enabling
`ARCHIDOC_CAPTURE_PILOT_ENABLED=true` **and** the existing approved OAuth pilot
policy routes `/` to this restricted page. The new flag is **not set by this
implementation**. Do not disable the existing pilot boundary to enable captures.
Either raw production pilot flag denies legacy APIs, even with incomplete OAuth
configuration. Development/native capture behavior is not this release's scope.

Fresh explicit consent requests exactly:

    ouvro:rooms:read ouvro:projects:read ouvro:captures:write

Old grants/refresh tokens do not acquire write permissions. New grants are
checked by current introspection on every project, rooms, upload and submit
request. Expired/rejected capture credentials pause dispatch and require explicit
reconnection. Capture APIs do not add proactive or ambiguous refresh retries;
the existing room pilot's bounded recovery remains separate.

## Data and credential boundaries

- The backend pins the approved account/project using the existing private
  production policy. No identifiers or credentials belong in this document.
- Only the new delegated capture-pilot endpoints are used for project details,
  upload issuance and snag creation. Both upstream authentication headers are
  backend-only. Rooms retain their exact supplied reference text.
- One JPEG/PNG/static WebP photo, maximum 12 MiB and 20 million pixels.
  HEIC conversion occurs in the browser before the final bytes are hashed/saved.
  ARCHIDOC remains responsible for authoritative decoding, hash/size checks,
  re-encoding, EXIF removal, and project-bound attachment ownership.
- Upload tickets and issuance URLs persist only in the existing encrypted OAuth
  session payload. The browser receives the temporary signed PUT URL in memory,
  **never the ticket**. No new database schema is needed.
- Browser IndexedDB holds a separate photo-only queue: original UUID, captured
  time, immutable fields and final photo Blob/hash. It never reads, migrates or
  submits the old queues. Existing production queue dispatch is paused before
  state/media mutation while the server pilot boundary is present or unknown.
- Browser Web Locks serialize dispatch across tabs. Unsupported browsers retain
  local records but do not dispatch. The server session advisory lock serializes
  ticket issuance/submission with auth rotation and logout.
- A confirmed upload is checkpointed before submit; ambiguous submit responses
  replay submission first. Signed expired tickets are preserved for exact receipt
  recovery. An explicit upload-expired/not-uploaded response re-enters upload
  with the same identity/content. Changed content conflicts; rejected records are
  retained. A corrected draft receives a new UUID only on explicit user save.
- Acknowledged browser records never replay automatically. Do not reuse IDs after
  manually deleting ARCHIDOC items. A reserve is an unlinked architect-side draft,
  not a change to a signed/terminated PV or contractor registry identity.

## Boundaries deliberately retained

Observations, DQE, tasks/voice, notes, archives, video/audio and contractor-directory
calls remain denied in production. Pending old records are retained, not migrated.
The room-pilot and development tools remain useful and isolated; the unreferenced
room-router compatibility re-export was removed, not the delegated room endpoint.

## Verification and remaining release gates

Local API tests substitute all provider/storage responses and use memory-backed
encrypted-session-compatible fixtures; browser verification intercepts every API
and storage request. This does not establish real provider consent, live storage,
production writes, production database behavior or native capture readiness.

Before publication/activation:

1. Confirm ARCHIDOC's implementation and the private approved account/project
   policy match; coordinate publication separately.
2. Review staging and unattached final-object retention with ARCHIDOC. This client
   does not grant deletion permissions or invent a storage sweeper.
3. Review encrypted issuance-record retention. The current session bounds issuance
   history to 100 local IDs; entries expire with the existing session lifecycle.
   Logout/session loss removes server tickets but not browser photos. Any replay
   requiring replacement issuance must still keep the original UUID/content and
   rely on ARCHIDOC's idempotency checks—never silently mint a replacement capture.
4. Verify real HEIC conversion and signed storage PUT/CORS on target browsers.
5. Only after release approval, activate the separate flag, obtain fresh consent,
   and perform the owner's separately authorized, bounded live capture test.

No production migration, configuration change or live submission is performed
by the local test suite or application build.

## Coordinated activation and disabled-pilot handling

ARCHIDOC reports a separate default-off `OUVRO_CAPTURE_PILOT_ENABLED` gate.
It is not OUVRO's `ARCHIDOC_CAPTURE_PILOT_ENABLED` flag; both systems need
separate approval. Do not set either flag during local verification.

ARCHIDOC's `503 CAPTURE_PILOT_DISABLED` is an administrative stop, not an
ordinary transient 503 or a request to renew consent. OUVRO preserves the code
through its backend, pauses browser delivery across open tabs, retains the
original upload/submit checkpoint and all photo metadata, and does not spend a
retry attempt. Its own `CAPTURE_NOT_AVAILABLE` response is handled identically.
After approved activation, the owner uses **Check access**; fresh consent is
requested explicitly only if required. Ordinary 429/503 failures retain bounded
backoff.

The logout/fresh-consent recovery fixture exercises OUVRO's session removal,
new cookie/CSRF bootstrap, consent callback, missing-ticket response, replacement
issuance and matching duplicate receipt with the original capture identity.
The provider and storage are substituted; this is not a production storage test.

ARCHIDOC's proposed retention periods remain **unapproved and unimplemented**:
staging eligibility after 24 hours plus a 24-hour recheck; unattached final images
after seven days plus a 24-hour recheck; no age deletion of attached images.
Approving these periods does not install a cleaner. Durable in-flight leases,
live and retained-document reference checks, exact-version deletion and protected
idempotency receipts must be addressed in the upstream cleanup implementation.

Release sequence, requiring owner approval at the relevant stages:

1. Retain the owner's bounded retention exception recorded in ARCHIDOC's
   2026-10-03 handoff: the synthetic JPEG, single live JPEG and orphan copies from
   failed attempts may remain private until separately approved cleanup.
   Automatic cleanup is not a prerequisite for this bounded test. General
   retention periods are still unapproved; there is no automatic deletion guarantee.
2. Complete read-only production storage/CORS checks; obtain separate approval
   for any configuration changes.
3. Publish ARCHIDOC and OUVRO with capture disabled, then verify protected routes.
4. Approve the narrowly scoped ARCHIDOC activation needed for fresh consent and
   a synthetic browser PUT test. With separate approval, OUVRO may enable
   `ARCHIDOC_CAPTURE_PILOT_ENABLED` for consent/readiness and upload authorization,
   but keep `ARCHIDOC_CAPTURE_DISPATCH_ENABLED` absent/false.
   This new delivery gate defaults off, blocks snag submission on the backend,
   and prevents automatic queue uploads/submissions in the browser. Missing
   `dispatchEnabled` status metadata also fails closed. Local saves stay intact.
5. Verify real signed PUT/CORS from the approved OUVRO origin with a non-sensitive
   synthetic image. Issuing a signed capability and uploading are separate
   approved actions, not read-only checks.
6. Inspect the intended browser queue before enabling delivery: authorization
   to test one capture is not authorization to send unrelated pending records.
   Separately approve `ARCHIDOC_CAPTURE_DISPATCH_ENABLED=true`, restart/drain
   instances as appropriate, and use Check access. Perform one live défaut capture
   and confirm one item/photo and no acknowledged replay after reload.
   Closing the delivery gate returns `503 CAPTURE_DISPATCH_PAUSED`; this pauses
   queues without consuming retries or changing identity/content/checkpoints.

ARCHIDOC's handoff certifies only targeted local pilot preparation, not its whole
application's managed-publish approval. Its source-bound release checks and
schema-proposal/backup review remain separate requirements; do not bypass them.
Production storage/CORS, lifecycle, versioning and soft-delete are unverified:
the metadata-read 403 is an access limitation, not proof of misconfiguration.
Use an authorized storage operator's sanitized evidence for the actual production
target; workspace bucket settings are not proof of production identity.
