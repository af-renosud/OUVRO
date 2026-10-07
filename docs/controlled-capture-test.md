# One-photo défaut test

> Historical test instructions only. The separate photo pilot is retired and
> normal-flow acceptance is complete. Do not run these live-test steps.
> See [current guidance](normal-submissions-current.md).

The owner approved building this bounded test after confirming the iPhone room
picker. This document describes the implementation and remaining live checks;
it is not evidence that a production record was created or verified.

## Entry and permissions

Open the capture-test action in the Rooms screen. It opens `/capture-pilot` in
the external browser, because ARCHIDOC's supplied delegated write contract is
browser/BFF-only. Native room consent is deliberately not reused for writes.
Obtain fresh consent for rooms-read, projects-read and captures-write. The
existing server policy still pins the approved account and project.

Native capture queues, DQE, documents, video/audio, observations and unrelated
browser records remain paused. Do not remove the legacy route deny boundary.

## One release-wide record

Set `ARCHIDOC_CAPTURE_TEST_LOCAL_ID` to one newly generated lowercase UUIDv4
using the workspace configuration flow. This is a nonsecret identifier, not
an authorization credential. Preserve it across restarts, publication,
reconnection and retries; do not rotate it to work around an error. A different
ID authorizes a different test and needs a new decision.

Without a valid configured ID, upload and submission fail closed. With it, the
server accepts only that ID; submits must be `defaut` with a `TEST — ` title
prefix. The UI uses the fixed ID and refuses to overwrite a locally saved
record. Server-side upload/payload immutability and upstream idempotency preserve
the original operation through ambiguous responses.

The existing independent switches remain:

- `ARCHIDOC_CAPTURE_PILOT_ENABLED`: access to delegated capture consent/routes.
- `ARCHIDOC_CAPTURE_DISPATCH_ENABLED`: permission to submit.
- ARCHIDOC's own `OUVRO_CAPTURE_PILOT_ENABLED`: upstream administrative gate.

This implementation does not change these settings or publish either system.
Enabling the OUVRO switches alone cannot activate ARCHIDOC.

### Authorized activation update

The owner subsequently reported ARCHIDOC enabled and explicitly requested OUVRO
activation for one non-sensitive JPEG défaut. OUVRO's two production capture
switches are now configured true, retaining the existing account/project and
test ID. These settings and the JPEG-only/fresh-consent safeguards require
republishing before becoming live. Storage permissions are unchanged.

Old capture grants are rejected until a fresh capture callback binds the grant
to the nominated test ID. JPEG-only checks apply to new upload requests and
previously issued uploads at submission. The form asks the user to confirm that
the JPEG contains no sensitive information. No content-sensitivity detector is
claimed. Saving/reconnecting still never authorizes automatic sending.

## User flow

1. Connect with fresh capture consent.
2. Prepare one photo, a test title, a selected room and optional location detail.
   The exact room reference is preserved; combined location is limited to 500
   UTF-16 units without truncation.
3. Save the test locally. Saving, reopening, reconnecting or receiving a
   cross-tab queue notification must not by itself authorize sending.
4. Explicitly send this test when delivery is enabled. Retries keep the same ID,
   photo and fields. Other records remain stored but are never selected.
5. Retain the returned ARCHIDOC ID and inspect the actual ARCHIDOC record.

## Live acceptance

Before uploading, retain the existing restricted-storage/signed-PUT checks and
bounded retention exception described in `restricted-photo-pilot.md`. No viable
backup evidence is required again for the owner's already accepted exception.
Never use a room-read token or the global integration key alone as write consent.

Confirm in ARCHIDOC that the record has:

- The intended approved project and `défaut` classification.
- The clearly marked test title.
- Exactly the intended photo.
- The exact room reference plus optional detail in Localisation.

An intake acknowledgement is not this readback. The delegated contract supplies
no record-readback endpoint; use ARCHIDOC's own UI or its agent's authorized
read-only inspection. Do not add an invented readback URL or mark verification
complete automatically. Leave the test record and private uploads for inspection;
cleanup requires separate authorization.

## Implementation verification — 2026-10-04

- 48 focused capture API, queue and production-boundary tests passed.
- TypeScript, server build and production-mode iOS/Android exports passed.
- Focused lint: zero errors; two existing effect-cleanup warnings in Rooms.
- One phone-sized browser pass with intercepted APIs/storage verified exact
  room/detail composition, length validation, fixed-ID saving, no sends on save
  or reload, explicit send, unrelated-queue isolation and receipt wording.
- An isolated dispatch-disabled browser context saved locally without writes.
- A production-only test identifier was configured; no activation switches were
  changed. No live consent, storage upload or ARCHIDOC record was created.

The browser evidence is synthetic. Live acceptance above remains outstanding
after user publication and coordinated activation.