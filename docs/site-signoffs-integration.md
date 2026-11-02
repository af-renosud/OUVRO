# Site sign-offs integration

## Delivery status

OUVRO has the capture entry, local drafts, review, submission/recovery adapter,
history and acknowledgement UI. Local tests use fabricated identities, storage,
recipients and provider responses. They do not send email.

**Live operations are intentionally blocked.** The default sign-off authorizer
returns `503 SIGNOFF_IDENTITY_UNAVAILABLE` before any upstream request, including
directory reads and uploads. Drafts can still be saved locally.

## Trusted identity contract gap

The existing normal-write authorization result exposes a verified subject and
project ID, but not an architect display name. Its existing token scope is for
other capture operations, not a documented sign-off authority. The new handoff
requires a trusted author ID/name and architect/project authorization.

No second login or new OAuth connection was added, no existing gates were
relaxed, and no mobile author value is accepted. There is no environment switch
that fabricates an author or bypasses this boundary.

Before enabling live operations, agree the server-owned identity contract and
replace the fail-closed `authorizeSignoff` adapter. It must:

- Authenticate the existing architect session, verify the architect role and
  access to the exact requested project, and derive both ID and display name from
  trusted server data.
- Protect cookie-authenticated mutations against CSRF; reject ambiguous credentials.
- Supply the native app with the existing session credential path if required,
  without embedding the integration key or initiating an additional OAuth flow.
- Bind retry attribution to the original submitting identity; account changes
  must not silently substitute another author for an existing request key.
- Apply to every new read and write route, not only creation.

The router takes an explicit authorizer dependency for isolated tests. No
test-identity route or fake backend is registered in the app.

## Wire and failure semantics

OUVRO routes are `/api/signoffs/:projectId`, with `/recipients`, `/attachments`,
`/submissions/:requestKey`, `/:id`, and `/:id/send`. They adapt the corresponding
ARCHIDOC paths in the attached 3 November 2026 contract. Only the configured
ARCHIDOC origin receives the server Bearer; redirects and cookie forwarding are
disabled. Responses are no-store and sign-off bodies/paths are excluded from
request logging.

`OUVRO_SIGNOFFS_ENABLED=false` disables all new routes. Its default does not
override the independent trusted-identity requirement.

Recipients are selected from the directory. Client author fields and unknown
creation fields are rejected. Server upload checks enforce one multipart file,
the allowed MIME/signature combinations and 15 MiB maximum. Each reviewed
instruction has at most five attachments. There is no external attachment URL
fetch, forced resend or arbitrary email override.

The local store persists each draft separately and serializes changes by its
immutable request key. It freezes reviewed content before uploads and persists
each successful upload reference before continuing. Upload failures can leave
unattached upstream objects; upstream v1 supplies no garbage collection or
idempotent upload-recovery endpoint. A crash after an upload succeeds but before
its reference persists may require uploading that file again.

Creation timeouts/5xx trigger lookup by the original project/key. They do not
immediately issue a second POST. Explicit recovery first looks up the original
key, and retries the exact payload only if missing. No reconnect listener or
background timer sends drafts. `sending`, `sent`, `uncertain`, acknowledged, and
closed/resolved records cannot be re-sent from the UI. HTTP 202 alone is not
success. Receipt is never represented as approval, delivery, reading, work
completion or an identity-verified signature.

Status descriptions are rendered as inert native text rather than executable
HTML. Remote attachments are represented by counts only; retained local files
provide previews. The paginated history includes only mobile-origin records.

## Release verification still required

1. Resolve the identity contract above and verify authorization/CSRF/account
   continuity using fakes before enabling live operations.
2. Coordinate ARCHIDOC publication and its additive migration separately. Do not
   infer publication from its development tests or this OUVRO implementation.
3. Obtain explicit approval for one designated test-recipient send and
   acknowledgement. Confirm provider acceptance separately from receipt.
4. Verify native file picking/previews, offline restart and background/foreground
   polling on a physical iPhone. Browser tests do not prove iOS behavior.
5. Build/deliver the native update separately; backend publication does not update
   an installed TestFlight app.

## Local checks

`npx tsx --test server/routes/__tests__/signoffs.test.ts client/lib/__tests__/signoff-store.test.ts`

`npm run check:types`

The project's production-bundle check must remain in sync with server changes:
rebuild the tracked server bundle, then run its existing freshness and production
regression tests. No live-email operation is part of these commands.
