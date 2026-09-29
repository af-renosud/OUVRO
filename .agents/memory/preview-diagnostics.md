---
name: Preview loading diagnostics
description: Distinguish OUVRO application loading from Replit's surrounding Preview panel.
---

Do not treat a working app URL or screenshot as proof that the user's Replit Preview panel has recovered.

**Why:** The browser tools open the inner OUVRO page, not the surrounding Replit mobile UI. During a reported long-running Preview spinner, a timed browser check confirmed that OUVRO rendered and Settings worked, without establishing the state of the user's outer panel. An initial screenshot also caught normal project loading before its timeout and was insufficient to verify recovery.

**How to apply:** Distinguish app content (OUVRO logo/tabs) from the outer preview loading indicator. For time-dependent failures, inspect after the relevant deadline, and explicitly state which surface was verified. Do not keep changing application code to address an unobserved outer-panel failure.