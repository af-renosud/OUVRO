---
name: Release lint performance
description: Distinguish generated-bundle diff cost from lint command or OAuth failures.
---

When release lint stalls, check generated-bundle formatting diffs before blaming command resolution or source parsing.

**Why:** During release-readiness diagnosis, offline ESLint finished parsing the unchanged minified Expo bundles but spent its time inside the Prettier plugin's text-diff calculation. Source-only results completed; they were not a completed full-target lint run.

**How to apply:** Compare candidate and baseline with the same target set and rules, and clearly label partial results. Do not silently exclude generated artifacts, disable formatting rules, or reformat unrelated source to obtain a passing release check; any lint-scope policy change needs explicit approval.

Release preparation approval on 2026-10-02 allowed separating generated build output and workspace tooling/package caches from authored-source checks. Keep all existing rules on application source.

**Why:** Generated bundles caused pathological formatting diffs; the workspace's downloaded package cache also caused an unrelated Prettier crash. Neither is authored application code. Existing app-wide React hook and formatting debt must still be reported, not suppressed to declare a clean release.