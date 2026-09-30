# ARCHIDOC production web pilot — review only

This is a preparation checklist, **not** approval to change production. At the
last production check, `ouvro_oauth_sessions` was absent; that observation must
be rechecked by an authorized reviewer before any rollout. No migration, SQL,
environment change, Publish, production write, or network test is authorized by
this document. Do not copy real identifiers, credentials, tokens, room records
or other personal data into this file; use the verified private handoff.
For managed production databases, the older "review and apply migration to the
intended database" wording in `docs/archidoc-oauth-handoff.md` must be read as
development staging followed by a separately approved Publish diff, **never**
direct production SQL execution.

## Separate approval gates

1. **Schema/staging approval:** verify which database the deployed app actually
   uses and review its existing schema. `server/migrations/0068_archidoc_oauth.sql`
   documents the required shape, not a production execution command. For
   Replit-managed PostgreSQL, reconcile the shape in the *development* schema
   through a controlled, separately authorized staging step, then inspect it.
   `shared/schema.ts` presently models an unrelated `users` table only; do not
   add OAuth columns to `users` or assume a migration file is automatically
   applied. Review Drizzle/dev push behavior and any diff for unintended drops
   (including this session table) before using it. Do not invoke a push just to
   stage this review. If production uses an external PostgreSQL connection,
   Publish does **not** migrate it; confirm its documented migration workflow
   and target before proposing a separate change.
2. **Publish approval:** for a managed production database, only a later,
   separately approved Replit Publish may apply the reviewed development-to-
   production schema diff. Inspect the Publish preview for just the intended
   additive table, index and permissions; resolve any rename/drop warnings
   explicitly and do not select data overwrite. Abort if the diff cannot be
   reconciled safely. Never execute the SQL file directly against production,
   put DDL in startup/build, or use a production migration script. Schema
   readiness is not OAuth activation.
3. **Activation approval:** only after schema, grants, configuration, callback
   registration and handoff have been independently verified, obtain explicit
   approval for the production web pilot flags and a bounded account/project
   test. Leave all activation flags unchanged and the pilot disabled until then.
   Publishing alone must not enable the pilot.

## Exact schema and shape review

Expected table: `public.ouvro_oauth_sessions` with `id text PRIMARY KEY CHECK
(length(id) = 64)`, `payload text NOT NULL`, `expires_at timestamptz NOT NULL`;
index `ouvro_oauth_sessions_expiry` on `expires_at`. The primary key supplies
its own unique index; no other columns or foreign key to `users` are required.
`id` is a SHA-256 hex digest of the profile-scoped browser session ID; `payload`
is an AES-256-GCM encrypted session containing credentials and subject, **not**
cleartext. `expires_at` is the session expiry, not automatic physical deletion.
Confirm table existence, column names/types/nullability, primary key, check
constraint, expiry index and owner/grants against the development schema and
the eventual Publish diff; do not treat `CREATE TABLE IF NOT EXISTS` as proof
that an existing table has the correct shape. Confirm the expected shape in
production by authorized *read-only metadata inspection* after Publish, before
any pilot use. No record contents or real IDs need to be exported for review.

Review `REVOKE ALL ON ouvro_oauth_sessions FROM PUBLIC` and effective
privileges, including defaults, inheritance and table ownership. Determine the
actual OAuth runtime DB role from the deployment configuration privately: it
needs schema `USAGE` and table `SELECT`, `INSERT`, `UPDATE`, `DELETE` only for
session load/upsert/rotation/logout/retention; avoid broad schema/table grants
or a hardcoded role in this artifact. Confirm who owns the table and who runs
the approved cleanup job, with no extra role permissions by default. If the
managed Publish diff does not carry the intended grants/revoke, pause and
resolve access through a separately reviewed supported path, not ad hoc
production DDL. Advisory locks in the session store do not require table DDL.

## Configuration and key custody (no values here)

Production web OAuth requires `ARCHIDOC_OAUTH_ENABLED=true`, a dedicated
`ARCHIDOC_OAUTH_CLIENT_SECRET` for the `ouvro-web` registration, a *separate*
`ARCHIDOC_OAUTH_ENCRYPTION_KEY` (base64 of 32 cryptographically random bytes),
`DATABASE_URL`, and backend-only `OUVRO_API_KEY`; the OAuth secret must differ
from the integration key. Verify production callback registration and pinned
discovery/issuer/audience against the trusted handoff, not browser-supplied
values. Never paste values or identifiers into tickets or this document.
Discovery failures emit one bounded `oauth_discovery_failure` diagnostic per
protocol instance, with stage (`network`, `http`, `redirect`, `body`, `json` or
`contract`), elapsed time and, when available, sanitized status/content type,
URL marker and allowlisted transport code. A stage narrows where validation
stopped; it does **not** establish the upstream root cause. Redirects are
rejected without following them; the public failure remains
`OAUTH_DISCOVERY_INVALID`. Do not add response bodies, raw exception messages
or credential-bearing URLs to incident notes.
Retain and protect the encryption key: replacement makes existing sessions
unreadable. Plan controlled key rotation only with prior session invalidation,
logout/revocation handling and a re-login window; do not casually rotate it.

The pilot is **default disabled**. Its separate server-only gates are
`ARCHIDOC_OAUTH_PILOT_ENABLED=true`,
`ARCHIDOC_OAUTH_PILOT_SUBJECT` and
`ARCHIDOC_OAUTH_PILOT_PROJECT_ID`, populated only from the verified secure
handoff after approval. Both strings must be nonempty, at most 200 characters,
trimmed and free of control characters; exact matching is enforced. The
subject is the authenticated **ARCHIDOC account subject**, not an OUVRO user,
email, browser claim or guessed identifier. The project is the authorized
ARCHIDOC project ID. Do not use development profile flags or synthetic IDs
for production. Disabling the pilot stops new authorized access, but existing
credentials may still require owner logout/revocation and retention cleanup.

## Retention, failure and bounded verification (future only)

Arrange a separately approved periodic deletion of expired rows
(`expires_at < now()`); expiry filters reads but leaves encrypted data at rest
until cleanup. Agree on retention cadence, monitoring and backup lifecycle,
including any snapshots, with the database owner. Never log cookies, tokens,
authorization codes, CSRF, session payloads or real IDs. On failed auth,
denial or unavailable upstream, verify no unintended connection remains;
use owner logout to remove the local row and request refresh-token revocation.
Check `revocationConfirmed`: false means local invalidation succeeded but
remote revocation was not confirmed and needs escalation to ARCHIDOC/operations,
not a claim of full remote logout. If a DB write or key decode fails, stop the
pilot and investigate rather than bypassing persistence or weakening access.

After all three approvals, an authorized browser-only test should check:

1. Pilot initially unavailable without the flags; enabled bootstrap exposes
   no project until connection. Use the intended ARCHIDOC account/project from
   the private handoff, never an OUVRO identity as a substitute.
2. Start authorization by explicit click, complete the registered callback,
   check a connected status and read only the authorized project's real rooms.
   Wrong subject/project, revoked access, denied callback and expired access
   must not expose rooms. Do not create captures, reservations, defects, notes
   or other production project records merely to test login.
3. Disconnect, confirm local session removal and remote revocation outcome;
   verify a subsequent read is unauthorized. On failure, disable the gate,
   follow the owner logout/revocation and incident process, and check that
   expired session rows are purged on schedule.

Expected database data changes during this future auth-only sequence are
**OAuth session rows only** (insert/update/rotate/delete) plus upstream token
issuance/revocation; the room/status checks are reads. No application project
or capture writes are in scope. The start-abuse limit is held in process-local
memory, not a shared distributed limiter: replicas and restarts reset it.
Keep exposure bounded and review edge-level rate limits/monitoring separately;
do not mistake this limit for account authorization.

## Activation impact and final cleanup

While the production pilot switch is on, OUVRO denies all legacy `/api`
endpoints except health and the delegated OAuth/room endpoints. This pauses
normal production project browsing and write APIs, including native clients
of that production server; development/native development testing remains
unchanged. Review this test-window impact before activation. The isolated
browser page is `/archidoc-pilot`. OUVRO cannot restrict independently
authenticated requests made directly to ARCHIDOC outside OUVRO.

After the first disconnect, reconnect using a fresh authorization transaction,
repeat the exact identity/project checks and room read, then disconnect that
new grant. Confirm final revocation and return the pilot switch to disabled.
For production sessions, a successful revoke response alone is insufficient:
`revocationConfirmed` requires authenticated introspection to report the
previous access token inactive as well.