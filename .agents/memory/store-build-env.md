---
name: Store builds lack Replit env
description: App Store/TestFlight builds compile on Expo's servers without Replit env vars; client needs built-in server defaults.
---

App Store/TestFlight builds created by the Publishing "Launch to App Store" wizard compile on Expo's
servers, not in the workspace, so EXPO_PUBLIC_* values from Replit's env are absent. The client
therefore keeps built-in defaults for the published OUVRO server and ARCHIDOC's public origin.

**Why:** Without them the store app opens but cannot reach any API (found 2026-10-25 when the
user moved off Expo Go after Expo Go jumped to SDK 58).

The lockfile must not contain Replit-internal mirror URLs (package-firewall.replit.local/.internal):
Expo's Mac builders can't reach them and `npm ci` dies with "Exit handler never called!".
`.npmrc` sets replace-registry-host=always so installs use each machine's own registry.
Launch builds run in the Replit-managed Expo account; REPLIT_EXPO_SESSION_SECRET (expo-session
header to api.expo.dev GraphQL) can read its workflow runs and build logs (logs are gzip).

**How to apply:** If the production domain or ARCHIDOC origin changes, update the defaults too.
Launch build logs live in the Expo account (renosud), not in Replit deployment builds; at that
date the account had no Expo project, meaning the first launch failed before any build was created.

Related (2026-10-25): a deployment secret showing a broken-link icon in Publishing → Production app
secrets is NOT delivered to the server (absent, not empty) even though it appears set. Fix is
"Sync to workspace value" in its ⋮ menu. The startup error logs per-secret presence to spot this.

Launch uploads exclude attached_assets/: any app code requiring files from there fails the EAS
"Export Expo app" step ("Unable to resolve module"). Keep app images in assets/. Workflow log
files are Brotli-compressed (content-encoding: br), not gzip.

The App Store launch writes a .env on the builder that sets EXPO_PUBLIC_DOMAIN to a private
*.replit.dev workspace domain; phones can't reach it (shows NETWORK_OFFLINE). Release (!__DEV__)
builds must ignore EXPO_PUBLIC_DOMAIN and use the published host. Verify by downloading the IPA
(build artifacts.buildUrl via GraphQL) and grepping main.jsbundle for replit.dev.

For read-only launch status, the managed Expo session authenticates as a
`PartnerActor`, not a `User`. Query `meActor { ... on PartnerActor { accounts {
apps(offset: 0, limit: 20) { builds(offset: 0, limit: 3) { status appVersion
appBuildVersion createdAt } submissions(offset: 0, limit: 3, filter: {}) {
status createdAt } } } } }` using the session header without logging it.

**Why:** The regular Expo token can show a different account with no apps, while
`me` returns null for the managed session. Neither proves no launch exists.

**How to apply:** Check managed builds and submissions separately; a finished
submission confirms upload, not Apple processing, review approval or public release.

OUVRO is intended for private use within the owner's organization, not general
sale or a publicly discoverable App Store listing. A final distribution method
has not yet been selected.

**Why:** The owner explicitly stated this release audience when asking about
leaving TestFlight.

**How to apply:** Confirm private Custom App versus unlisted distribution before
production App Review/release. Do not treat successful TestFlight upload as
authorization to release a public listing; unlisted links are not access control.
