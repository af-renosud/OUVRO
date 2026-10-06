---
name: ARCHIDOC public origin
description: Legacy project-read hostname can time out independently of working OAuth.
---

Use the verified canonical ARCHIDOC origin for legacy project/media reads as well as the delegated connection.

**Why:** On 2026-10-06, the old archidoc-app-archidoc.replit.app project-list endpoint timed out while the same endpoint on archiouvro.com returned successfully. Working consent/health checks therefore did not prove the mobile project list was reachable.

**How to apply:** Check the mobile read origin separately when projects fail. Public Expo configuration is bundled into mobile JavaScript; updating the environment requires rebuilding/publishing and reloading the mobile bundle. Never fix this by weakening authorization or enabling queued delivery.
