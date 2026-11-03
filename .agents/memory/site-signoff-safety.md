---
name: Site sign-off safety boundaries
description: Trusted attribution gap and explicit-send/recovery requirements for contractor site instructions.
---

Site sign-offs require explicit reviewed sending, with no automatic sends on reconnect. Acknowledgement means receipt only, never agreement, F&F client approval, completion or a verified electronic signature.

**Why:** The ARCHIDOC handoff describes an email-producing action whose timeout can conceal a successful dispatch. Automatic resend could duplicate a consequential instruction.

**How to apply:** Preserve one request key and frozen content through ambiguous results; reconcile first. Never reset an uncertain dispatch or silently create a replacement instruction.

Do not enable live sign-off access by reusing the shared integration key as architect identity, inventing an author name, or adding an unrequested login.

**Why:** The handoff requires trusted server author ID/name and architect/project authorization, whereas the existing authorization contract exposed only a verified subject and project binding during implementation.

**How to apply:** Resolve the server-owned identity and sign-off authorization contract before enabling the fail-closed adapter. Keep original-author continuity across retries/account changes. Local fake-identity tests do not establish live authorization, upstream publication or native delivery.

Sign-offs must not add a separate architect login, PIN or identity-check interaction.

**Why:** The owner explicitly wants uncomplicated authentication and regards the installed iPhone app as being used by its legitimate phone owner.

**How to apply:** Reuse the existing ARCHIDOC connection/session for background author attribution where supported. Do not treat iPhone ownership alone as a verified architect identity or silently remove project authorization.
