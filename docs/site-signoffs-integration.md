# Site sign-offs integration

## Delivery status

OUVRO has the capture entry, local drafts, review, submission/recovery adapter,
history and acknowledgement UI. Local tests use fabricated identities, storage,
recipients and provider responses. They do not send email.

The individual-session requirement is removed from both mobile requests and the
server. Sign-offs use the same company integration-key proxy model as other
OUVRO functions. ARCHIDOC checks the server-held Bearer, live project, record
association and recipient rules. The mobile app does not contain the shared key.

Read-only checks subsequently confirmed the published recipients/history routes
return expected JSON. The owner authorized production activation. No live-email
acceptance test is implied by either publication or read-only verification.

## Agreed operational authority

The owner's 3 November 2026 instruction supersedes the earlier connected-user
contract: this is a small-company app, the same company owns both systems, and
company-authorized app use conveys operational authority. Office ratification is
assumed. Do not require architect identification, personal login, per-user token
introspection or project grants for sign-offs.

ARCHIDOC's input schema still requires an author. New records use the stable
application identifier `ouvro-company-authority`, not an invented person or a
claimed ARCHIDOC user. The declared-authority name remains:
`Utilisateur OUVRO — agissant avec l’autorité de l’architecte`.
This is declared attribution, not a verified ARCHIDOC account or legal signature.

Before the first upload/create, the reviewed draft obtains and persists a
server-signed attribution snapshot from `/authority`. It binds project, request
key and original author label. Creation verifies the signature and project/key
binding before contacting ARCHIDOC. Older signed author snapshots are retained
unchanged, without requiring that individual to sign back in. The signature uses a
purpose-separated HMAC with the existing server encryption key; it is not an
personal identity check or access credential. Key rotation can
invalidate unresolved snapshots; reconcile these rather than regenerating them.
Older attempted drafts without a snapshot may be looked up but never silently
reattributed and reposted. Mobile author fields remain rejected.

There is deliberately no individual caller-authentication layer on these proxy
routes, matching the owner's chosen company-app trust model. Do not claim the
shared Bearer proves which physical person used the app. Other OAuth flows are
unchanged. No test-identity route or fake backend is registered in the app.

## Wire and failure semantics

OUVRO routes are `/api/signoffs/:projectId`, with `/recipients`, `/attachments`,
`/submissions/:requestKey`, `/authority`, `/:id`, and `/:id/send`. Except for the
local attribution snapshot route, they adapt the corresponding
ARCHIDOC paths in the attached 3 November 2026 contract. Only the configured
ARCHIDOC origin receives the server Bearer; redirects and cookie forwarding are
disabled. Responses are no-store and sign-off bodies/paths are excluded from
request logging.

`OUVRO_SIGNOFFS_ENABLED=false` disables all new routes. Its default does not
override ARCHIDOC's integration Bearer and live-project checks.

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

1. Verify the native recipient picker and read-only history without any personal
   session, and verify the server-held company integration is configured.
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
