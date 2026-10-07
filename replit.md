# OUVRO — Mobile Companion App

On-site documentation companion for architects/PMs. Captures media,
annotations, voice tasks/commands, and DQE videos in the field, syncs into
the ARCHIDOC construction-management platform when signal returns. Dual
brand: OUVRO + Architects-France. French-first UI.

## Stack
- **Mobile:** Expo SDK 54, React Native, React Navigation 7+, TanStack Query.
- **Backend:** Express + TypeScript, port 5000. Domain routers under
  `server/routes/`; ARCHIDOC proxying via `server/routes/archidoc-helpers.ts`.
- **DB:** PostgreSQL on Neon, Drizzle ORM. Schema in `shared/schema.ts`.
- **AI:** Gemini (audio → English transcription, EN → FR translation).
- **Distribution:** Expo Go (no standalone build).

## Run / Build / Test
- Dev: workflow `Start App` → `npm run server:dev && npm run expo:dev`
  (Express :5000, Expo :8081).
- Static Expo build for deploy: `npm run expo:static:build`. Must run in
  the deployment env or with `EXPO_PUBLIC_DOMAIN=<prod-host>` set —
  otherwise the build's manifest hygiene guard refuses to write.
- Server tests: `npx tsx --test server/__tests__/*.test.ts
  server/routes/__tests__/*.test.ts`.
- Client tests (need module mocks):
  `node --experimental-test-module-mocks --import tsx --test
  client/lib/__tests__/<file>.test.ts`.
- Full `tsc` never finishes here. Validate client changes by curling the
  Metro bundle: `http://localhost:8081/client/index.bundle?platform=ios&dev=true`
  → expect 200. Pre-existing tolerated tsc errors: `DictationButton`,
  `archidoc-api.ts`, `AnnotationScreen`.

## User Preferences
- Simple language, iterative changes, ask before major rewrites,
  detailed explanations preferred.

## Forbidden / careful
- **Never edit `package.json` or anything under `scripts/`** (stack rule).
- Never hard-code a domain on the client — use `getApiUrl()` /
  `process.env.EXPO_PUBLIC_DOMAIN`.
- Never re-introduce `no-cache` headers on `/`, `/manifest`, or
  `manifest.json` (see Expo Go Persistence below).
- Bundle identifiers in `app.json` are frozen unless the user asks.
- The client never calls ARCHIDOC directly — all ARCHIDOC traffic routes
  through the BFF, which holds the server-side `OUVRO_API_KEY`.

## Architecture Pointers
- Offline-first services live in `client/lib/offline-*.ts`, all built on
  the generic `client/lib/durable-queue-store.ts`. Queue UI:
  `client/screens/QueueScreen.tsx`.
- Retry ceilings PAUSE automatic retrying, never permanently park items;
  every queue revives on NetInfo reconnect and via the Queue screen.
  Media/audio files are deleted only after confirmed upload.
  Exception: consent-bound normal réserve/défaut attempts stop after failure or
  interruption and require reconciliation before any separately authorized retry.
  They must not revive through reconnect, restart or bulk queue actions.
  Current room-submission/retirement guidance: `docs/normal-submissions-current.md`;
  earlier photo-pilot handoffs are historical, not activation instructions.
- Cross-queue hand-offs (voice command → task/snag/note) must stay
  idempotent: provenance field + startup reconciliation + strict persists
  (see `.agents/memory/voice-command-handoff.md`). Guarded by
  `client/lib/__tests__/offline-voice-commands.test.ts` +
  `voice-command-handoff.integration.test.ts`.
- `server/cache-headers.ts` — single source of truth for Expo cache
  headers; guarded by `server/__tests__/cache-headers.test.ts`.
- `shared/task-sync-types.ts` — task sync wire contract (see its JSDoc).
- BFF routers with mock fallbacks (site-reminders, contractors) default
  to mock/auto mode; `*_MODE=live|mock` env vars force a mode. Contractors
  falls back to the seeded mock ONLY on upstream 404 (route not yet
  deployed on ARCHIDOC); other upstream errors surface explicitly.
- API field mapping: `archidoc-types.ts` (types), `archidoc-api.ts`
  (runtime, all requests through `archidocApiFetch`); mappers normalise
  snake_case → camelCase and tolerate field-name variants.

## Feature Index (details in code)
- Capture FAB → Photo / Video / DQE / Audio / Action.
- Observation, task, annotation, DQE, snag queues — local-first, dequeue
  only on ARCHIDOC 200 OK.
- Voice commands: logo tap → record → fire-and-forget queue → background
  transcribe/interpret → auto-create task/fault/reserve/note under the
  command's original project, marked "⚠ Créé par commande vocale — à
  vérifier". 422 not-understood is terminal (manual "Traiter" only).
- Site Reminders ("Points à vérifier"): per-project ARCHIDOC checklist,
  read + toggle-done, offline-first.
- Project Lock (sticky project selection), Project Asset Hub, DQE
  Browser, PDF viewer with capture-for-annotation.
- Cold-start overlay: branded splash until `NavigationContainer.onReady`.

## Design Tokens
Colors, typography, spacing, shadows: `constants/theme.ts` (`Colors`).
Touch targets ≥48pt, FAB 92pt. `boxShadow` on web, native `shadow*` props
on iOS/Android. Dual brand in `client/components/HeaderTitle.tsx`.

## Environment
- `OUVRO_API_KEY` — shared secret for ARCHIDOC intake (Bearer on intake
  endpoints; `x-api-key` on DQE capture). Must match ARCHIDOC's value.
- `EXPO_PUBLIC_DOMAIN` — explicit deployment host override (highest
  precedence in `getDeploymentDomain()`).
- `REPLIT_INTERNAL_APP_DOMAIN` — set automatically in deploy env.
- DB connection + Gemini key via Replit secrets.
- ARCHIDOC base URL: `https://archidoc-app-archidoc.replit.app`.

## Expo Go Persistence (poor-signal field use)
Expo Go always revalidates the manifest on cold launch — no
`expo-updates fallbackToCacheTimeout`. We minimise the cold-start
network dependency:

- **Cache headers** (single source: `server/cache-headers.ts`).
  Manifest endpoints (`/` + `expo-platform` header, `/manifest`,
  `static-build/*/manifest.json`): `public, max-age=300,
  stale-while-revalidate=2592000` + `Vary: expo-platform, Accept`.
  Landing page: same. Content-addressed bundles
  (`/<timestamp>/_expo/static/...`): `public, max-age=31536000,
  immutable`. Do not regress — test-guarded.
- **Service worker** (`server/templates/sw.js`). Pre-caches shell +
  manifests + launch bundles; SWR for manifests, cache-first for
  bundles. Bump `CACHE_VERSION` on any SW change.
- **Build URL hygiene** (`scripts/build.js`). Rewrites `127.0.0.1:*`,
  `localhost:*`, `*.replit.dev` URLs Metro bakes into the manifest to
  the deployment host, then fails the build if any forbidden host
  remains. `static-build/*/manifest.json` is a build artifact — never
  commit it.
- **Limitation:** zero-revalidation persistence needs a standalone EAS
  build; out of scope while the team uses Expo Go.

## Pre-Deployment Audits
Settings screen exposes three copy-to-clipboard prompts
(`client/lib/audit-prompts.ts`): Database, Application, Data Persistence.

Agent shortcuts:
- **"update pre-deployment audits"** — re-read `shared/schema.ts`,
  `server/routes/*`, `client/lib/offline-*.ts`, regenerate the prompt
  text in `client/lib/audit-prompts.ts`.
- **"RUN REDEPLOYMENT AUDITS"** — execute all three audits in order
  (real SQL, real curl on :5000, real read of offline services) and
  produce a consolidated pass/fail report.
