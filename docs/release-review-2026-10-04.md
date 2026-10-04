# OUVRO capture-disabled release review — 4 October 2026

Reviewed application source: `250698d0c70dbf2319f761c4f70f303768617cee`.
Working tree was clean before review. No application code or production settings
were changed. This review does not authorize publication or capture activation.

## Results

- Tests: 414 passed. Initial broad `npx tsx --test` run passed 404 tests;
  two voice test files could not initialize without Node module-mocking support.
  Running those files with `node --experimental-test-module-mocks --import tsx
  --test` passed their 10 tests. No test failures remain from this run.
- `npm run check:types`: passed.
- `npm run lint`: passed, zero errors and 57 warnings. Warnings remain visible;
  no lint rules were weakened.
- Exact configured production build sequence (`expo:static:build` then
  `server:build`): passed in an isolated copy of committed source and installed
  dependencies, using the deployment-service-confirmed production domain.
  No production build was published.
- Platform development-to-production schema comparison: no diff, no statements,
  no destructive changes, no compatibility warnings.
- Read-only production catalog confirms users and encrypted OAuth-session tables,
  primary keys, username uniqueness and session-expiry index. No row data read.
- Production configuration inspection: capture-pilot and capture-dispatch opt-ins
  absent; OAuth and existing room-pilot boundary enabled; development OAuth opt-in
  absent. Required OAuth/session/integration secret existence confirmed without
  reading values.
- Deployment service reports an existing successful public VM deployment.
  The live capture page returns 404 and its API status returns ACCESS_DENIED:
  this is not evidence that the candidate capture routes have been deployed.
- Restarted development workflow after isolated build. Browser preview renders
  the disabled capture page. Optional native DevTools still reports missing
  libglib; preview also logs a resource 404. Neither prevented the page rendering
  or production build, but this is not a claim of warning-free runtime.

## Verdict and remaining evidence

Technical checks passed for a capture-disabled release. Final publication
clearance remains pending OUVRO-specific production backup evidence: a recent
restore point, timestamp/timezone and retention setting. ARCHIDOC's backup does
not cover OUVRO. No restore was attempted or independently verified.

After owner-approved disabled publication, verify the newly published protected
routes and existing authenticated room access. Local room/OAuth fixtures are not
proof of live authenticated room access; no live consent flow was initiated.

Storage administrator confirmation and restricted-origin signed-PUT verification
remain activation gates, not blockers to a disabled publication. Activation,
synthetic upload and one live capture each require separate approval. Keep both
OUVRO capture switches off for initial publication.

Evidence applies only while reviewed application source, dependencies, schema and
production settings remain unchanged. Temporary command logs are under
`/tmp/ouvro-release-review/`; they are not durable release assets.