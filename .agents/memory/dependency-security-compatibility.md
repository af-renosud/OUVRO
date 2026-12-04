---
name: Dependency security compatibility
description: Compatibility and evidence limits when remediating transitive vulnerabilities.
---

Upgrade a direct parent before overriding a transitive dependency across a module-format change. Preserve the module interface expected by the consumer, not just the function names.

**Why:** A security-fixed URI decoder changed from CommonJS to ESM. Overriding the old CommonJS consumer produced `decodeComponent is not a function`; upgrading the navigation parent removed that dependency safely.

**How to apply:** Test navigation deep-link parsing after decoder changes and exercise actual consumers of major-version overrides. A successful bundle alone does not prove runtime interop.

Do not assume that a CommonJS dependency advertising `__esModule` has a default export.

**Why:** A dual-format glob upgrade retained its named CommonJS API but had no default export. Babel's default-import helper trusted the marker, leaving its resolver's import undefined.

**How to apply:** Exercise the importing consumer, including less common option paths such as globbed root directories, rather than only requiring the upgraded package directly.

Treat source patches and version-based audit clearance as separate evidence.

**Why:** The latest braces and node-forge releases had no published fixes for open advisories. Verified source patches blocked the affected inputs, but scanners continued reporting their unchanged upstream versions.

**How to apply:** Keep installation patches fail-closed, verify the installed code with security regression tests, and explicitly report residual audit findings. Do not rename packages, invent versions, or suppress advisories to claim a clean audit.