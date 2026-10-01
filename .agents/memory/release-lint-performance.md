---
name: Release lint performance
description: Distinguish generated-bundle diff cost from lint command or OAuth failures.
---

When release lint stalls, check generated-bundle formatting diffs before blaming command resolution or source parsing.

**Why:** During release-readiness diagnosis, offline ESLint finished parsing the unchanged minified Expo bundles but spent its time inside the Prettier plugin's text-diff calculation. Source-only results completed; they were not a completed full-target lint run.

**How to apply:** Compare candidate and baseline with the same target set and rules, and clearly label partial results. Do not silently exclude generated artifacts, disable formatting rules, or reformat unrelated source to obtain a passing release check; any lint-scope policy change needs explicit approval.