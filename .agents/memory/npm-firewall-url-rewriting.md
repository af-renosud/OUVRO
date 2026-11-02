---
name: npm firewall URL rewriting
description: Avoid duplicate registry paths while retaining Replit package firewall checks.
---

When npm downloads fail with a duplicated `/npm/npm/` path, inspect the registry-host replacement setting before treating the package as unavailable.

**Why:** With `replace-registry-host=always`, npm rewrote an already firewall-hosted tarball URL and duplicated its path. A command-local `--replace-registry-host=npmjs` succeeded through the same firewall without bypassing security checks.

**How to apply:** Use that command-local setting for affected npm operations; do not switch away from the firewall. Keep committed lockfile tarball URLs public for external build portability, preserving the registry-provided integrity hash.
