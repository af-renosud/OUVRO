# Dependency security remediation

## Published fixes

The October 7, 2026 dependency refresh enforces `proxy-addr >= 2.0.8`
(GHSA-jqcg-44mw-7w3h), `source-map-js >= 1.2.2`
(GHSA-68fv-2mgg-jv7q), and `compression >= 1.8.2`
(GHSA-vc2v-76pw-4v95). Expo is updated within SDK 57 to pick up
current CLI and Metro dependency versions.

The application stays on Expo SDK 57 / React Native 0.86 and Express 4.
Express, Drizzle ORM/Kit and React Navigation Native are updated within their
existing API lines. Updating React Navigation removes its old query-string
decoder rather than overriding a CommonJS dependency with an incompatible ESM
module.

Overrides set safe minimum versions for affected transitive dependencies, retaining
the API majors expected by their consumers. Xcode's only UUID usage is `uuid.v4()`,
which remains available through CommonJS in UUID 11. The retired
`@esbuild-kit/esm-loader` is replaced with its maintained successor, `tsx`, through
an npm alias; this removes its obsolete esbuild 0.18 dependency. No database
migration or production data change is involved.

## Two upstream advisories without published fixes

As verified again on 2026-10-07, both latest releases still have open advisories:

- `braces@3.0.3`: [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).
- `node-forge@1.4.0`: [GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv).

These are not suppressed, renamed, assigned invented versions, or excluded from
the audit. Version-based dependency scanners **still report these two high
findings**, including vulnerability propagation to their parent packages in
`npm audit`. A clean audit requires a future patched upstream release or a
compatible replacement.

The checked-in patches remediate the reported code paths:

- Braces rejects brace/parenthesis nesting before constructing excessively deep
  ASTs. Compile, expand and stringify also enforce a fixed recursion ceiling of
  128 for callers supplying ASTs directly. Exceeding it raises an intentional
  `SyntaxError`, not an uncontrolled stack overflow. Caller options cannot
  disable the security ceiling. This follows the depth-limiting recommendation
  in [upstream issue 70](https://github.com/micromatch/braces/issues/70).
- Node-forge checks the element count of the nested DigestAlgorithm, in addition
  to the outer DigestInfo. It accepts only an OID with an optional NULL and rejects
  extra unconsumed elements. The fix is from
  [upstream proposed patch 1152](https://github.com/digitalbazaar/forge/pull/1152).
  Valid signatures with and without the optional NULL continue to work.

`postinstall` runs `patch-package --error-on-fail`. The patch runner is a production
dependency so installation with dev dependencies omitted still applies the
fixes. Installation must fail if a patch stops applying. **Do not install with
`--ignore-scripts`**: that leaves these two dependencies unpatched. After any
dependency refresh, run the regression test below against the installed packages.
Replace each patch with a published fixed dependency when one becomes available;
do not delete it merely to silence installation errors.

## Regression checks

```sh
node --test server/__tests__/dependency-security.test.cjs
npm audit
```

The regression tests check every locked copy of the dependencies with published
fixes, proxy trust boundaries, indexed source-map offset rejection, native zlib
resource cleanup after client disconnects, patch installation configuration,
ordinary brace behavior, deeply nested
strings and direct ASTs, valid RSA signatures, and malformed DigestAlgorithm
elements. The two version-based high findings above are an explicit audit
limitation, not a claim that upstream has released fixes.
