---
name: Production bundle parity
description: Source tests and successful publication do not prove the checked-in executable is current.
---

Check the actual production executable when retiring routes, not only source imports.

**Why:** Publication rebuilt correctly and live retirement checks passed while the checkout's compiled executable still contained the old routes. A direct production start could therefore restore behavior that source tests considered removed.

**How to apply:** Regenerate the production bundle after server changes and exercise its retirement and fail-closed behavior with isolated fixture configuration. Do not mistake live build success for checkout parity.

Freshness verification must not repair the artifact it is evaluating.

**Why:** Rebuilding in place before comparison would conceal the stale-checkout
failure and report success for an artifact different from the submitted one.

**How to apply:** Compare against a separately compiled reference, fail on drift,
and leave rebuilding/reviewing the tracked artifact as an explicit corrective step.
