---
name: Metro and transient workflow files
description: Avoid watching Replit workflow state during Metro startup
---
Keep transient workflow state and Replit-managed tooling folders out of Metro's file crawl and watcher.

**Why:** Workflow restarts remove log directories while Metro is traversing them; the fallback watcher throws ENOENT and exits before serving any bundle. Retrying the restart reproduced the failure. Tooling updates also replace temporary skill directories during an already-running session, causing the same fatal watcher error and subsequent 502s.

**How to apply:** Preserve exclusions for both workflow state and managed skills when changing Metro configuration. A workflow can still show running because Express survived while Metro exited; verify the manifest and bundle, not just workflow status. Missing optional Linux DevTools libraries may also log an error, but are not the cause of this watcher crash.