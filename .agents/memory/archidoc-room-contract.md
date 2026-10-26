---
name: ARCHIDOC room text and access contract
description: Maintainer-confirmed text-only room selection and cross-app authorization constraints.
---

The owner confirmed both the published Safari room pilot and the separate
native iPhone Rooms screen returned five room labels on 2026-10-04, with
screenshots after connection. Treat both room-reading paths as live-verified.

**Why:** This is owner-provided live evidence beyond synthetic fixtures.

**How to apply:** Do not reopen native login, storage/CORS or upstream publication
work for these already-working room reads. Do not extend this confirmation to
selection in the capture-form picker, saved capture readback, DQE or documents.

On 2026-10-04 the owner confirmed “that all works fine” after the published
shared-picker iPhone test instructions (select, reopen and clear in Rooms).

**Why:** This confirms the picker interaction beyond browser fixtures.

**How to apply:** Treat the Rooms picker test as complete; do not repeat it
without a new failure. This is not confirmation of a saved capture in ARCHIDOC
or permission to enable capture delivery.

Room selection is a text convenience, not a structured room relationship. Preserve the exact room reference in `location`, optionally followed by additional detail; do not invent stable IDs.

**Why:** On 2026-09-29 the ARCHIDOC maintainer confirmed rooms are mutable reference strings and snag intake discards unknown fields. The coordinated approach deliberately matches ARCHIDOC's text-based localisation rather than adding a database relationship.

**How to apply:** Enforce the upstream 500 UTF-16-code-unit location limit without truncation. Renaming rooms does not rewrite saved text, and duplicate snag retries do not update the original location.

Plain nonblank room labels without dots are valid alongside structured references. Floor and room-number metadata may be empty strings; a missing display name must not hide the reference.

**Why:** The 2026-10-02 ARCHIDOC compatibility handoff clarified that its editor accepts plain labels such as `SALON`; its endpoint was being corrected to accept those too. The exact production entry behind the earlier rejection was not established.

The owner subsequently confirmed on 2026-10-02, with a production pilot screenshot after a fresh incognito connection, that plain room labels with empty location metadata were retrieved and displayed. This confirms the browser room-read path, not capture writes, native production behavior, or whether token recovery was exercised.

**How to apply:** Preserve the supplied reference verbatim, never reconstruct it from metadata or filter out empty metadata. Structured-reference syntax validation remains upstream; propagate upstream errors rather than converting them to empty room lists. Local compatibility does not establish upstream publication.

The agreed 2026-09-29 delegated contract supersedes the earlier session-cookie proposal: room reads use per-user opaque OAuth Bearer tokens plus the backend-only integration key in X-OUVRO-API-Key. Never substitute a shared staff session or blindly forward an OUVRO cookie.

**Why:** The global integration key does not establish individual project access. The maintainer explicitly requires active-user/project checks and user/project-scoped offline snapshots.

**How to apply:** Web uses Authorization Code + PKCE; Expo Go uses device authorization with manual browser return, not claimed HTTPS callbacks. Each grant covers one project. Strict refresh rotation forbids retry after uncertain success; require reauthentication instead. Clear snapshots on logout or known access loss; do not fall back to cached rooms after authorization rejection. Source implementation is not proof of publication: verify an authorized deployed read before activation.

Keep the manual browser-return device flow for Expo Go; do not replace it merely because browser approval does not automatically reopen OUVRO.

**Why:** On 2026-09-29 the user confirmed this approach on a real iPhone: development consent followed by return to Expo Go displayed the same two rooms as the web test. This is evidence for that read-only path, not for capture writes or production readiness.

**How to apply:** Explain the manual return before starting consent. Keep native lifecycle and capture-save verification separate from successful room reading.

Do not activate external OAuth connections until ARCHIDOC's implementation handoff, and do not publish without separate authorization.

**Why:** The user authorized OUVRO implementation against the agreed interface while ARCHIDOC endpoints and registrations were not live. Fixture-based preparation must not be confused with end-to-end availability.

OAuth cancellation must be durable, not just an in-memory generation check.

**Why:** Rotation can commit upstream before a client crash, and cancellation can occur during a secure-store write. Likewise, offline web logout cannot delete a server-owned HttpOnly cookie.

**How to apply:** Consume persisted refresh credentials before exchange; compensate a cancelled credential write before releasing its serialized storage lock. Persist a nonsecret web logout barrier and destroy any surviving old server session before reconnect can clear it. Never trust a callback outcome query string as proof of authorization.

Development transport must be explicitly separated from the fixed OAuth identity.

**Why:** ARCHIDOC's development handoff retains the canonical issuer/audience but issues isolated development grants through development HTTPS endpoints. Following canonical discovery would accidentally target production.

**How to apply:** Use explicitly approved development discovery and pin every advertised endpoint to the approved development origin, preserving issuer/audience validation. Register exact development callback/origin separately; reject overrides in production. Never transfer grants or credentials across environments. Development testing authorization does not authorize publishing or production writes.

Keep synthetic OAuth testing separate from capture submission.

**Why:** The synthetic ARCHIDOC project belongs only to its development database, while existing capture endpoints remain unchanged and may target production. Adding it as an ordinary capture project would risk sending test writes to the wrong environment.

**How to apply:** Keep the synthetic project out of ordinary capture pickers and queues. The 2026-09-29 follow-on handoff authorizes exactly one synthetic réserve and one défaut through a separate development-only path, with immutable IDs/payloads/destination and one controlled replay each. Never retarget the normal capture queue. Open browser OAuth on the exact registered origin, not the preview's alternate `.expo` hostname.

Saved capture readback requires ARCHIDOC's own development session or its agent's read-only development query.

**Why:** The capture endpoint uses the backend integration key, while room OAuth only grants room reads. The capture create response omits persisted Localisation; neither a successful POST nor room catalogue read proves it was saved correctly.

**How to apply:** Preserve the working OAuth flow and never export browser cookies or substitute room tokens for write/readback credentials. Report submitted IDs with readback explicitly pending until ARCHIDOC confirms exact location and réserve/défaut classification. Leave the two authorized synthetic records for inspection.

ARCHIDOC native login forms require real-browser CSRF verification, not only HTTP fixtures.

**Why:** ARCHIDOC's 2026-09-29 browser investigation reported that its `no-referrer` policy caused Chromium form POSTs with `Origin: null`. HTTP tests explicitly supplying Origin missed this. Cross-site redirect chains also omitted Strict session cookies before interaction persistence.

**How to apply:** ARCHIDOC reported fixing its form policy to `same-origin` and adding a same-origin continuation before reading/updating the pending session. Preserve strict CSRF/origin checks. Start a fresh OUVRO connection after upstream login-page changes; an old form retains its old policy. Reaching consent is not proof of successful callback/token exchange.

ARCHIDOC's real authorization response includes RFC 9207 `iss`, although the original callback examples omitted it.

**Why:** Real browser consent reached OUVRO but its strict parameter allowlist rejected this field before exchange. Code/state-only fixtures missed the interoperability difference.

**How to apply:** Validate the issuer against the canonical `https://archiouvro.com`, including in development; never validate it against the transport hostname or accept duplicates. Use synthetic callback values in tests, never copied real codes or state.
## Room-only sign-in (decided 2026-10-25)
The owner chose: ARCHIDOC sign-in for the room list only, with sending still on the integration key. The separate server flag ARCHIDOC_ROOM_SIGNIN_ENABLED lifts the pilot allowlist for room reads.
**Why:** NORMAL_CONSENT/pilot flags turn on the pilot boundary, which blocks key-based sending.
**How to apply:** never use consent or pilot flags to fix room access. Hide write-consent UI unless the server reports normal consent.

## Automatic room list (decided 2026-10-26)
The owner chose automatic rooms and will change ARCHIDOC so GET /api/ouvro/projects/:id/rooms accepts the integration key alone. OUVRO tries the key-based list first and uses sign-in only while ARCHIDOC still answers 401 SESSION_REQUIRED.
**Why:** a per-project sign-in step confused field use; the owner wants it in the background.
**How to apply:** once ARCHIDOC allows key reads, the sign-in fallback can be removed. Don't remove it before then.
