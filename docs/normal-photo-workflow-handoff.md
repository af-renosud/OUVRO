# Normal browser photo défaut workflow — 2026-10-05

> Historical handoff only. This browser workflow is retired. Do not apply the
> switches or proposed routes below. See [current guidance](normal-submissions-current.md).

## Implemented locally

The browser root now opens `/photo-capture`, the regular Capture / Saved drafts
workflow, instead of the single-test interface. `/capture-pilot` remains for
retained pilot records. Native launch routing is preserved; no native capture
implementation or other module was changed.

New normal drafts have their own UUID and local provenance, and keep their
manual title without a forced test prefix. One JPEG, manual description,
optional existing room plus detail and optional manual contractor are supported.
Existing records are neither rewritten nor migrated.

Local persistence is still mandatory. Saving validates, adds without overwriting,
and reads the committed record back. Diagnostics expose only operation stage,
allowlisted exception name and fixed validation issue codes. No photo, title,
description, location, account, token, cookie or signed URL is logged.
Post-commit UI failures no longer claim that persistence failed. Ambiguous
readback blocks a fresh save and keeps the original identity for read-only
reconciliation. Photos and form fields are retained when saving fails.

## What the reported local failure establishes

The published catch originally discarded both record validation exceptions and
IndexedDB exceptions; it also enclosed form cleanup after commit. The earlier
device exception cannot be recovered retrospectively from server logs.
Private browsing, quota, encryption and IndexedDB are not established causes.

The diagnostics fix makes the next occurrence actionable, but is not evidence
that the original device-specific cause has been reproduced or corrected.
Do not clear storage, delete drafts or ask for repeated blind retries.

## OUVRO OAuth investigation

OUVRO starts a same-origin POST with its own CSRF header, creates server-held
state/PKCE values, and returns a top-level ARCHIDOC authorization URL. Its
parameters are response_type, client_id, redirect_uri, scope, resource,
project_id, state, code_challenge and code_challenge_method.
OUVRO does not construct ARCHIDOC's login form, read its session cookie, or
supply its login CSRF token. These are separate origins and CSRF boundaries.
Existing click/busy guards prevent duplicate starts within a tab.

The supplied ARCHIDOC diagnosis was `csrf_token_mismatch` on its login form,
with Origin accepted. The published navigation-metadata change did not fix it.
No OUVRO-side cookie/cache change is justified by that evidence. A normal-browser
login fix remains unverified, not resolved by the successful Incognito consent.

### Precise ARCHIDOC request

Trace one normal-browser authorization/login transaction internally, using
non-sensitive correlation IDs. Compare session continuity from authorization
entry through login-form render and login POST. Record server instance/key-version
identifiers and boolean or keyed-fingerprint comparisons of the form token and
session token; do not export token/cookie values or credentials.

Determine where the compared values diverge: session replacement, token rotation,
parallel form requests, cookie selection/path/domain, shared session persistence,
or another demonstrated cause. These are investigation branches, not claimed
causes. Confirm the fix with automated normal-browser authorization tests,
including concurrent tabs and return navigation, without relaxing CSRF checks.

## Release boundary and required upstream agreement

Normal browser reads retain the existing approved account/project, delegated
capture consent and fresh test-bound grant check. Normal writes use separate
OUVRO `/api/photo-captures/projects/:projectId/...` routes, forwarding to the
existing delegated ARCHIDOC capture endpoints with unchanged schemas.

`ARCHIDOC_NORMAL_PHOTO_ENABLED` defaults off and has NOT been enabled.
The existing pilot write paths still require the nominated test UUID and test
label. Removing normal UI test wording does not open this gate.

Before enabling normal delivery, ARCHIDOC must explicitly confirm whether its
restricted delegated endpoints permit repeated user-selected défaut UUIDs and
ordinary manual titles for the SAME approved account/project. If not, coordinate
its scoped rollout first. No broader access, storage/CORS change, réserve,
contractor-directory operation, native write route or bulk sending is requested.

Each send requires selection and confirmation for exactly one normal draft.
Old queues cannot become eligible by publishing or enabling this flag. Reload,
reconnect and background queue notifications do not authorize sending.

Provider acknowledgement is not saved-record readback. The actual photo,
classification and location must still be verified through ARCHIDOC's authorized
UI or read-only inspection; no readback endpoint is invented.

## Verification evidence

- 62 focused API, local-queue, root-routing and cache tests passed.
- TypeScript and server build passed.
- Phone-sized browser verification used intercepted provider/storage fixtures.
  It induced a native IndexedDB `DataCloneError`, observed the safe write-stage
  diagnostic and intact form/photo, then saved with the same retained UUID.
- Browser checks verified normal titles/manual fields, rollout-disabled local
  saving, old-record exclusion, single-selected-draft sending and no sends on
  reload. No live provider writes were made.
- A unit test verified that a committed record survives a readback error and
  cannot be overwritten. This particular failure was not browser-driven.
- Normal-workflow uncertain submission failures now require explicit same-ID
  retry rather than an automatic retry timer.

These checks do not identify the owner's original iOS exception, prove
normal-browser ARCHIDOC login, or establish production upload/readback success.
