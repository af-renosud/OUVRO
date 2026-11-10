---
name: Reliable native screen exits
description: Why site-use screens should have an explicit visible exit rather than relying solely on the iOS header.
---

Essential site screens should have a visible app-rendered Back control that remains accessible during loading, errors, offline use and scrolling.

**Why:** The owner reported being trapped in Site Notes on a live iPhone build. Their screenshot showed an empty native back-button capsule. The exact iOS rendering cause was not reproduced; a gesture-only escape or automatically rendered native button is not a sufficient fallback.

**How to apply:** Keep the exit outside scrolling/data-dependent content, respect safe areas, and provide a route back to the same project when navigation history is absent. Do not claim that a successful JavaScript export verifies the physical iOS header.
