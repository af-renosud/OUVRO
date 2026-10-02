---
name: Isolated Expo build verification
description: Temporary release builds need real dependency paths for Metro assets.
---

Use a real copy of installed dependencies for an isolated Expo release build, rather than a node_modules symlink back to the workspace.

**Why:** Metro can embed the symlink's resolved workspace path in asset URLs. The temporary server then returns 404 for fonts even though bundle compilation succeeds. Hard links may also fail across the workspace and temporary filesystem mounts.

**How to apply:** Stop the workspace Metro server before an isolated build, copy the current candidate and installed dependencies without reinstalling, and restart the workspace workflow afterward. Otherwise the build may accidentally use the wrong running Metro instance.