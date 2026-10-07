---
name: Production bundle parity
description: Source tests and successful publication do not prove the checked-in executable is current.
---

Check the actual production executable when retiring routes, not only source imports.

**Why:** Publication rebuilt correctly and live retirement checks passed while the checkout's compiled executable still contained the old routes. A direct production start could therefore restore behavior that source tests considered removed.

**How to apply:** Regenerate the production bundle after server changes and exercise its retirement and fail-closed behavior with isolated fixture configuration. Do not mistake live build success for checkout parity.
