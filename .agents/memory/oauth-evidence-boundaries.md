---
name: OAuth evidence boundaries
description: Cross-app incident interpretation and limits on diagnostic-only work.
---

Treat code issuance, redirect completion, callback arrival, exchange dispatch, provider receipt, token persistence and browser room display as separate milestones.

**Why:** The October 2026 investigation established upstream code issuance and a later failed interaction lookup, but neither established why the original code was not exchanged. An isolated stale-login-return reproduction did not establish the production navigation sequence.

**How to apply:** Do not infer no token request from an unconsumed code, no callback from absent logs, or browser receipt from a completed server response. Keep local diagnostic IDs distinct from cross-app tracing, and diagnostic-format versions distinct from deployed revision identifiers. Diagnostic-only approval does not authorize speculative session/concurrency fixes, publication or another owner-led production attempt.