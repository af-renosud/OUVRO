# One normal-browser photo attempt — 2026-10-05

> Historical evidence only. This browser workflow is retired. Do not execute its
> activation or retry instructions. See [current guidance](normal-submissions-current.md).

## Release state

The currently published OUVRO `/photo-capture` page and JavaScript were checked
with public, read-only HTTP requests. They include the normal draft workflow and
sanitized local-save/readback diagnostics. The original device-specific local-save
failure remains undiagnosed; these checks do not establish its cause.

A further OUVRO publication is required for the new single-record restriction.
Production configuration is staged as follows:

- `ARCHIDOC_NORMAL_PHOTO_ENABLED=false`
- `ARCHIDOC_CAPTURE_DISPATCH_ENABLED=false`
- `ARCHIDOC_PHOTO_SINGLE_LOCAL_ID=5deb1004-0e66-438f-80b0-8831db04482b`

Do not rotate this UUID or reuse an older draft. It is the identity for one new
record across local save, upload, submission and subsequent reconciliation.
It is an identifier, not a credential.

The server rejects other UUIDs and the legacy test write paths while this
restriction is configured. Only the normal endpoint with this nominated UUID
may pass the separate exception; existing delegated account/project/scope checks
remain mandatory. JPEG, défaut, Minor and blank room/location/contractor are
enforced. Existing drafts are not changed or sent.

Local saving never authorizes sending. The browser requires selection and a
confirmation. A persisted attempt prevents another send from the UI, including
after reload and under the cross-tab dispatch lock. Failed/uncertain attempts
require reconciliation, not automatic replay.

## ARCHIDOC coordination — confirmation still required

Please confirm when the pending OAuth service-worker exclusion and stale-login
recovery changes are **published**, with your normal-browser verification result.
The handoff says they were not yet published; OUVRO has no contrary confirmation.
Do not treat Incognito success or local tests as a normal-browser production fix.

After the owner sends the nominated record once, reconcile that UUID against
the SAME already approved account/project:

1. Exactly one new record exists; return its non-sensitive ARCHIDOC record ID.
2. It is a défaut, severity Minor.
3. Title: `Photo transfer verification`.
4. Description: `Controlled integration check—not a request for remedial work.`
5. Actual photo opens correctly; location and contractor are blank.
6. No older or unrelated draft was submitted.

No live photo request has been made during OUVRO preparation. This document is
not a success report.

## Owner's phone steps — only after both publications are confirmed

1. Open the published `/photo-capture` page in the normal browser. Leave any
   separate tab with unsaved photo/details open. Connect to ARCHIDOC if needed.
2. Choose one non-sensitive JPEG; use the title and description above, Minor,
   and leave room/location/contractor blank.
3. Choose **Save draft locally**. Verify that the saved card shows the nominated
   UUID above. Nothing should have sent.
4. Select that draft, then **Send selected draft**, and confirm once.
5. Stop. Keep the saved card; it carries the UUID, last-attempt timestamp and,
   if received, ARCHIDOC record ID and response timestamp.

If login or saving fails, stop there and retain the error evidence. If delivery
fails or is uncertain, do not retry. Do not clear storage or switch to Incognito.
An acknowledgement is not final verification: ARCHIDOC must inspect the photo
and record before success is declared.

## Preparation verification

- 55 focused tests passed, including the single-UUID exception with both general
  delivery switches off, rejection of other records, and prevention of a second
  uncertain dispatch. TypeScript and server build passed.
- Phone-width browser checks observed nominated-ID local saving, an untouched
  older draft, a retained uncertain submission, timestamps, and disabled resend
  after reload/reselection.
- The browser tester could not confirm interception of its synthetic PUT and
  snag POST, so exact transport counts and fully mocked end-to-end delivery are
  not claimed. It stopped without retrying. The development server runs in
  development mode and its capture status reports disabled; those write routes
  reject before accessing the provider. No live photo transfer is established.
