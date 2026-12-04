# Dependency security remediation — 2026-12-04

## Requested findings

All 13 findings in the requested dependency remediation were removed from the
locked dependency tree, including nested copies:

| Package     | Previous version(s)   | Installed version |
| ----------- | --------------------- | ----------------- |
| body-parser | 1.20.8                | 1.20.9            |
| Zod         | 3.25.76               | 4.6.7             |
| glob        | 9.3.5, 10.5.0, 13.0.6 | 14.0.7            |
| minimatch   | 8.0.7, 9.0.9, 10.2.6  | 11.0.10           |
| node-forge  | 1.4.2                 | 1.4.4             |
| qs          | 6.16.0                | 6.17.1            |

The older minimatch 3 branch remains for consumers using its function-style API;
it is outside the reported advisory's affected range.

## Compatibility decisions

- Zod's published fix requires version 4. Upgraded drizzle-zod to 0.8.3, which
  supports Zod 4, and deduplicated transitive Zod consumers onto the fixed version.
  No application schemas or validation rules were relaxed.
- Older glob and minimatch majors have no published fixes for the requested
  advisories. Overrides select fixed, dual CommonJS/ESM releases instead of
  retaining vulnerable nested copies. The chosen glob release also includes
  the newer ignore-pattern security fix.
- babel-plugin-module-resolver's latest release (5.0.3) still assumes glob has
  a default export. The existing fail-closed `patch-package` postinstall now
  applies a narrow namespace-import correction. Its root-directory expansion
  and alias resolution are exercised in the security regression suite.
- Existing braces security patch and all application workflows remain in place.
  No production deployment or database change was performed.

## Verification

- Dependency audit: none of the 13 requested findings remain.
- Security regressions cover installed/locked versions, compressed request
  handling, bounded collection validation, glob cancellation, minimatch
  optimization limits, qs serialization, and Forge TLS/HTTP/Ed25519 behavior.
- Babel alias/root resolution, rimraf glob deletion, React Hooks error formatting,
  and Expo configuration were checked against the upgraded dependencies.
- TypeScript passed; 353 server/OAuth/route tests passed.
- Production bundle freshness and executable tests passed without rebuilding or
  modifying the checked-in executable.
- Expo exports succeeded for web, iOS, and Android. This verifies compilation,
  not a physical-device acceptance test.
- Lockfile clean-install dry run and postinstall patch application passed.
- Development server health and the landing page were checked. The optional
  desktop React Native DevTools reports a missing system GLib library in this
  environment; this did not prevent Metro startup or the platform exports.

## Separate findings outside the request

The fresh dependency scan also found five newer findings, not part of the
requested list. They remain unresolved; this is not a claim of a clean full audit.

| Advisory            | Package           | Severity |
| ------------------- | ----------------- | -------- |
| GHSA-ghv9-86vm-4v8m | cross-spawn 7.0.6 | Critical |
| GHSA-m6qr-m48x-3xhh | cross-spawn 7.0.6 | High     |
| GHSA-37g9-w4hg-h9qr | ws 7.5.13         | High     |
| GHSA-37g9-w4hg-h9qr | ws 8.22.0         | High     |
| GHSA-6jpm-p5cq-9q44 | terser 5.44.1     | Moderate |
