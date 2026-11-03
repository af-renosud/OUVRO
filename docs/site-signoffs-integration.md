# Site sign-offs integration

## Delivery status

OUVRO has the capture entry, local drafts, review, submission/recovery adapter,
history and acknowledgement UI. Local tests use fabricated identities, storage,
recipients and provider responses. They do not send email.

The former name-dependent block is removed. Every operation now verifies the
existing project-scoped ARCHIDOC connection. Missing/invalid sessions still fail
closed; drafts can always be saved locally. No new login or consent is initiated.

Publication preparation: read-only checks of the configured ARCHIDOC origin and
canonical `archiouvro.com` returned HTML 404 for recipients and history. Project
discovery succeeded, but sign-off publication/migration is not confirmed.
Production `OUVRO_SIGNOFFS_ENABLED=false` is therefore retained for publication.
After ARCHIDOC publishes its routes, repeat read-only checks before enabling this
flag; no live email is authorized by the readiness check.

## Agreed operational authority

ARCHIDOC's authority contract accepts the connected user as acting with architect
authority. The server reuses the same token introspection, project binding,
browser session storage and CSRF checks as the existing Rooms connection. Existing
pilot account/project restrictions are retained where that connection requires
them. This separate explicit operational-authority policy does not upgrade any
capture scope or activate unrelated normal writes.

The stable introspected subject becomes author.id. No trusted personal name is
available, so author.name is exactly:
`Utilisateur OUVRO — agissant avec l’autorité de l’architecte`.
This is declared attribution, not a verified ARCHIDOC account or legal signature.

Before the first upload/create, the reviewed draft obtains and persists a
server-signed attribution snapshot from `/authority`. It binds project, request
key, subject and exact author label. Creation verifies the signature and current
subject before contacting ARCHIDOC. Profile changes cannot reattribute a retry,
and account/project/key substitution is rejected. The signature uses a
purpose-separated HMAC with the existing server encryption key; it is not an
access credential and never bypasses session authorization. Key rotation can
invalidate unresolved snapshots; reconcile these rather than regenerating them.
Older attempted drafts without a snapshot may be looked up but never silently
reattributed and reposted. Mobile author fields remain rejected.

The router takes an explicit authorizer dependency for isolated tests. No
test-identity route or fake backend is registered in the app.

## Wire and failure semantics

OUVRO routes are `/api/signoffs/:projectId`, with `/recipients`, `/attachments`,
`/submissions/:requestKey`, `/authority`, `/:id`, and `/:id/send`. Except for the
local attribution snapshot route, they adapt the corresponding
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

1. Verify existing connected-user/project access in the target environment.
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
