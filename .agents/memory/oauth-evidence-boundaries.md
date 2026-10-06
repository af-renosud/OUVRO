---
name: OAuth evidence boundaries
description: Cross-app incident interpretation and limits on diagnostic-only work.
---

Treat code issuance, redirect completion, callback arrival, exchange dispatch, provider receipt, token persistence and browser room display as separate milestones.

**Why:** The October 2026 investigation established upstream code issuance and a later failed interaction lookup, but neither established why the original code was not exchanged. An isolated stale-login-return reproduction did not establish the production navigation sequence.

**How to apply:** Do not infer no token request from an unconsumed code, no callback from absent logs, or browser receipt from a completed server response. Keep local diagnostic IDs distinct from cross-app tracing, and diagnostic-format versions distinct from deployed revision identifiers. Diagnostic-only approval does not authorize speculative session/concurrency fixes, publication or another owner-led production attempt.

Generic redacted API logs do not identify an OAuth failure.

**Why:** During the pilot, unrelated legacy API denials were also labelled `delegated-auth`. Their fast 403 responses were mistakenly used to suggest a wrong-project connection failure.

**How to apply:** Require endpoint-specific, allowlisted error diagnostics before attributing a denial to OAuth or project restrictions. An unauthenticated status check cannot verify the phone's credential-bearing request. Never log tokens, query strings, project/account identifiers or raw upstream bodies to resolve this ambiguity.

Production pilot recovery is intentionally more restrictive than development session renewal.

**Why:** A controlled connection test must not silently become a broader recovery exercise or conceal an initial room-read failure behind eventual success. Refreshing during a status check or introspection would exceed the intended room-only recovery scope.

**How to apply:** Do not restore generic proactive refresh to the production pilot as a routine session fix. Preserve separate initial-failure and recovery evidence, and a durable recovery allowance that cannot reset across requests or process restarts. Changes to this policy require explicit scope review.

Consent-page CSP can block cross-origin navigation after a native form submission even when both server-side redirects finish.

**Why:** ARCHIDOC's isolated Chromium reproduction showed that `form-action 'self'` permits the initial same-origin POST and continuation but can block the final cross-origin redirect. Allowing the exact trusted callback origin resolved that reproduction. The violation message can name the original form action rather than the blocked redirect boundary.

**How to apply:** Check the consent document's effective CSP when redirect completion has no observed callback arrival; do not assume fetch/XHR or a PKCE failure. This is a demonstrated browser behavior, not proof of the owner's production failure or a claim about the current ARCHIDOC policy. Keep any remedy consent-page-scoped, server-configured and narrowly allowlisted, with browser regression coverage.