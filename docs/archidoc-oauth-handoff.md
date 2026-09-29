# OUVRO OAuth activation handoff

## Current boundary

The web Authorization Code + PKCE and Expo Go device flows are implemented
against the agreed 29 September 2026 contract. External authentication remains
enabled for isolated development testing after provisioning and readiness checks.
ARCHIDOC's implementation and development setup handoffs have been received. Fixture tests do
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
    Production browser origin checks require this published origin.
    Development uses only the explicitly registered profile described below.

## Isolated development profile

In development scope only, set both `ARCHIDOC_OAUTH_DEV_ENABLED=true` and
`EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED=true`. The server also requires
`NODE_ENV=development`; Expo must be running a development bundle. Production
does not select the development profile from either flag.

The reviewed endpoint and callback allowlist is in
`shared/archidoc-oauth-profile.ts`. Development discovery is fetched from the
pinned ARCHIDOC development origin, not the canonical production issuer.
Every required endpoint must exactly match its pinned origin/path, while the
issuer and resource audience remain canonical. A changed hostname requires
explicit review and re-registration, not a wildcard.

Metro forwards `/api` to the local Express backend without redirecting,
preserving callback queries and browser cookies. Web API requests use the
current browser origin. A callback without a valid transaction must return a
backend JSON error (or disabled-auth response), never the Expo HTML shell.

Browser session identifiers and native SecureStore records are separated by
profile. Do not copy database sessions, grants or credentials across environments.
The development client secret and separate encryption key have been supplied
securely. Configuration validation passed, the application database matched
the verified development migration target, and pinned discovery validated.
The session migration has been applied to development only, and the activation
gate is enabled in development scope only. A bare callback now returns
`401 SESSION_REQUIRED` with `no-store`, as expected without a browser transaction.
This is not evidence of successful cross-app login or matching client secrets.
No production migration or publishing is authorized.

## Verification still required

The browser OAuth sequence has been completed. For the next **real-device Expo Go
iPhone/iPad test**, use a development bundle with `NODE_ENV=development` and
`EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED=true` (and the existing server-side
development activation). On the phone/tablet open OUVRO → **Settings** tab →
**Development** → **ARCHIDOC development test**. Tap **Démarrer
l’autorisation appareil**, note the displayed user code, and approve only that
code and the intended development project in the trusted ARCHIDOC browser page.
Return manually to OUVRO (do not expect a deep link); foreground polling resumes
at the server's interval. **Je suis revenu(e) — vérifier** requests a poll only
when due. Use **Vérifier le statut**, **Lire les pièces réelles** and
**Déconnecter ARCHIDOC** to verify the actual account/project read and cleanup.
Use **Annuler l’autorisation** to abandon a pending code. The entry is absent
outside native development with the exact public flag set to `true`.
On 29 September 2026, the user confirmed successful iPhone Expo Go device
authorization and display of the same two development rooms as the browser test.
This verifies the native authorization/read happy path, not native
refresh/revocation/logout, Android, or production activation.
The subsequent isolated two-capture test also passed creation, controlled replay,
and persisted location/classification verification reported by ARCHIDOC from
`archidoc-dev`. See `docs/archidoc-development-capture-test.md` for evidence and
limits; this did not exercise the ordinary capture picker/offline queue on-device.

The prior synthetic-project web test is available in a top-level browser at:
`https://1bc12285-51be-45e6-8280-f1108f78c1ea-00-1m5ohoxt9q835.kirk.replit.dev/archidoc-dev-rooms`

Click **Connect to ARCHIDOC**. The page starts the existing browser-session,
state and PKCE flow and receives the real callback outcome before checking
access and reading rooms. It also provides status/read and logout controls.
Use this exact registered origin, not the preview's alternate `.expo` hostname.
This auth-only development entry deliberately does not put the synthetic
project into the capture picker or offer any capture writes.

- Actual PostgreSQL cross-instance locking, crash recovery and session storage.
- Published web callback, browser-bound state, CSRF and denial handling.
- Real Expo Go iOS/Android secure storage, foreground polling and browser return.
- Authorized room reads, expiry/refresh, revoked permissions, multi-project
  logout and offline-cache invalidation against the implemented issuer.
- Ordinary capture picker/offline queue device flow; the separate approved
  synthetic réserve/défaut save/readback test is complete.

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