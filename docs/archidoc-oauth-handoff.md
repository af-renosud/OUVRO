# OUVRO OAuth activation handoff

## Current boundary

The web Authorization Code + PKCE and Expo Go device flows are implemented
against the agreed 29 September 2026 contract. External authentication remains
disabled until ARCHIDOC supplies its implementation handoff. Fixture tests do
not establish published interoperability or actual Expo Go device compatibility.
Publishing requires separate user authorization.

## Before activation

1. Obtain ARCHIDOC's final implementation evidence, client registrations,
   discovery metadata and confirmation of the delegated room authentication.
   Reconcile any deviations with the agreed contract before connecting.
2. Provision `ARCHIDOC_OAUTH_CLIENT_SECRET` through secure secrets tooling,
   never chat. It must be the dedicated `ouvro-web` secret, not `OUVRO_API_KEY`.
3. Provision a separate `ARCHIDOC_OAUTH_ENCRYPTION_KEY` through secure tooling:
   base64 encoding of 32 cryptographically random bytes. Protect and retain it;
   replacing it makes existing encrypted browser sessions unreadable.
4. Review and apply `server/migrations/0068_archidoc_oauth.sql` to the intended
   database. This migration is deliberately not run at startup. Restrict the
   application role's access and arrange periodic expired-session cleanup.
5. Confirm `DATABASE_URL` and backend-only `OUVRO_API_KEY` are available.
   Set `ARCHIDOC_OAUTH_ENABLED=true` only after handoff and readiness checks.
   Missing configuration fails closed. Leave `ARCHIDOC_SNAG_ROOM_FIELD` unset.
6. Confirm exact registered web callback:
   `https://site-scout--clivegpalmer.replit.app/api/auth/archidoc/callback`.
   Browser origin checks deliberately require this published origin; development
   domains are not implicitly accepted or registered.

## Verification still required

- Actual PostgreSQL cross-instance locking, crash recovery and session storage.
- Published web callback, browser-bound state, CSRF and denial handling.
- Real Expo Go iOS/Android secure storage, foreground polling and browser return.
- Authorized room reads, expiry/refresh, revoked permissions, multi-project
  logout and offline-cache invalidation against the implemented issuer.
- Approved test-environment save/readback for both réserve and défaut.

No production records should be created merely to test authentication.
Existing snag submission authentication is intentionally unchanged.

## Offline behavior

Room snapshots are intentionally memory-only and scoped to verified user/project.
They can be reused during a verified network outage only until the last verified
access expiry. They do not persist across app restarts. Logout, known access loss
or expiry removes room visibility; queued field captures and manual location text
are not deleted.

Native refresh credentials are removed from secure persistence before rotation,
so an interrupted rotation requires fresh login rather than replaying a spent
refresh token. Web sessions apply the same durable consume-before-exchange rule.