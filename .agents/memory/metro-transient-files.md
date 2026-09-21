---
name: Metro and transient workflow files
description: Avoid watching Replit workflow state during Metro startup
---
Keep transient workflow state out of Metro's file crawl.

**Why:** Workflow restarts remove log directories while Metro is traversing them; the fallback watcher throws ENOENT and exits before serving any bundle. Retrying the restart reproduced the failure.

**How to apply:** Preserve the exclusion when changing Metro configuration. Missing optional Linux DevTools libraries may also log an error, but are not the cause of this watcher crash.