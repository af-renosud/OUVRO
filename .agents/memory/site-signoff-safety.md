---
name: Site sign-off safety boundaries
description: Trusted attribution gap and explicit-send/recovery requirements for contractor site instructions.
---

Site sign-offs require explicit reviewed sending, with no automatic sends on reconnect. Acknowledgement means receipt only, never agreement, F&F client approval, completion or a verified electronic signature.

**Why:** The ARCHIDOC handoff describes an email-producing action whose timeout can conceal a successful dispatch. Automatic resend could duplicate a consequential instruction.

**How to apply:** Preserve one request key and frozen content through ambiguous results; reconcile first. Never reset an uncertain dispatch or silently create a replacement instruction.

Use the existing authorized user's stable identifier and project binding for sign-off authority. The shared integration key authenticates OUVRO, not an individual.

**Why:** ARCHIDOC's authority contract accepts the owner's operational-authority assumption. It explicitly permits the non-personal label `Utilisateur OUVRO — agissant avec l’autorité de l’architecte` when a trusted display name is unavailable; lack of a name alone is not grounds to block access.

**How to apply:** Construct attribution on the server, freeze it before first submission and retain it through retries/account changes. Never invent an ARCHIDOC user mapping or infer an architect from project labels. Existing user/project authorization still applies to every proxy call. Confirm upstream publication separately before enabling live operations; the contract does not authorize real test emails.

Sign-off authority is a separate owner-approved operational policy using the existing project-scoped connection, not an implicit upgrade of capture-write permissions.

**Why:** The normal-capture switch is not enabled in the target environment, while the Rooms connection is enabled. Requiring capture consent would unnecessarily reintroduce the extra authentication the owner expressly rejected.

**How to apply:** Reuse existing connection verification and its applicable project/account restrictions, without enabling other capture routes or changing their scope checks.

Sign-offs must not add a separate architect login, PIN or identity-check interaction.

**Why:** The owner explicitly wants uncomplicated authentication and regards the installed iPhone app as being used by its legitimate phone owner.

**How to apply:** Reuse the existing ARCHIDOC connection/session for background author attribution where supported. Do not treat iPhone ownership alone as a verified architect identity or silently remove project authorization.
