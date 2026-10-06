---
name: Device redemption uncertainty
description: ARCHIDOC device-code replay can revoke the issued token family.
---

Never automatically retry a device-code exchange after an ambiguous transport outcome or after successful redemption followed by verification/storage failure.

**Why:** ARCHIDOC reported that its replay protection revokes the issued token family when a consumed device code is redeemed again. A lost response can therefore turn an apparently helpful retry into revocation. A production incident showed successful issuance followed by invalid_grant and revocation; the original grant type was not retained, so the exact replay cause remains unproven.

**How to apply:** Separate pending/slow-down polling from token acceptance. Discard the redeemable code on success; stop on uncertain outcomes and require fresh explicit consent. Never weaken provider replay protection or enable delivery to work around consent failures.
