---
name: Company-authorized site sign-offs
description: Owner's explicit no-individual-authentication policy and safe sign-off retries.
---

Sign-offs use the company application's server-held ARCHIDOC integration Bearer. Do not require an individual architect identity, OAuth session, token introspection, grant, PIN, biometric check or login.

**Why:** On 2026-11-03 the owner explicitly rejected the connected-user gate after it blocked recipient loading in TestFlight. The same small company owns ARCHIDOC and OUVRO, authorizes its app users to use all functions, and treats onsite instructions as ratified by its office. This supersedes the earlier handoff's per-user identity requirement.

**How to apply:** Match the existing company integration-key proxy model. Keep the integration secret on the server, not in the mobile binary. Attribute new instructions to the OUVRO application with the declared-authority label, never to an invented personal or ARCHIDOC user identity. Validate live project/record associations upstream. Do not use this sign-off fix to alter unrelated OAuth flows.

Preserve signed original attribution for older drafts without requiring the original individual to reconnect.

**Why:** Reattributing retries would change a frozen submission and risk duplicate or conflicting instructions.

**How to apply:** Keep the same key, content and signed author through recovery. Preserve signature verification and project/key binding, but do not compare authors against a current personal session.

Sending remains explicit after review; reconnecting never sends automatically. Receipt means receipt only, not a verified signature, work completion or automatic F&F approval.

**Why:** A timeout may conceal an accepted send; automatic retries can duplicate consequential instructions. Company ratification does not change the technical meaning of a recipient acknowledgement.

**How to apply:** Reconcile uncertain outcomes first. No auto resend, live test email or release beyond the user's approval.
