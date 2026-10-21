---
name: Production web pilot identity boundary
description: Approved simplification of pilot identity and separate production approvals.
---

## Owner override — rollout flags removed, 2026-10-21

The owner explicitly ordered bypassing further testing and restoring the original
key-based sync (notes/tasks queued from a meeting could not sync). All production
pilot/normal-write flags were deleted so the legacy boundary is open and phone
queues dispatch again, including previously paused items.

**Why:** Owner needs OUVRO on site now; says it worked before the rollout work and
will handle ARCHIDOC's side. ARCHIDOC's snags endpoint now rejects the integration
key (requires user OAuth), while notes/tasks still accept it.

**How to apply:** Do not reinstate rollout flags, pilot gates or test rounds without
the owner asking. On 2026-10-21 ARCHIDOC restored key-only access for snags and
media upload-URL endpoints (empty keyed POSTs return 400 validation, not 401).
ARCHIDOC's tasks endpoint also accepts unkeyed requests — their gap to close;
OUVRO always sends the key, so closing it is safe for OUVRO.
Same day, ARCHIDOC's /api/field-observations family (create, /:id/assets, download-url)
and /api/archive/files returned 401 AUTH_REQUIRED redirect:/login to the key (archive
files worked with the key in August). When restoring, probe EVERY ARCHIDOC path OUVRO
calls, not only the /api/ouvro/* ones. ARCHIDOC reopened all four to the key the same
evening; observation read/edit/delete and archive deletes remain login-only by design.

## Normal project authorization — 2026-10-17

The owner authorized fixing OUVRO's remaining single-project/account restriction
after normal use returned PILOT_PROJECT_FORBIDDEN for another project. Normal
consent and normal writes must use ARCHIDOC's token-derived user/project
authorization, not the historical pilot account/project allowlist.

**Why:** Removing visible test screens alone left normal connection checks,
consent and uploads blocked by the old pilot. The owner is coordinating the
ARCHIDOC handoff separately and requested the OUVRO-side correction.

**How to apply:** This supersedes the older requirement below to retain the
pilot account/project limits for normal operation. Preserve exact token project
binding, account continuity, explicit write consent, CSRF, upstream permission
and attachment checks, and paused historical queues. It does not authorize
live test submissions, replaying old records, changing rollout flags, or bypassing
an ARCHIDOC denial. Pilot-only mode remains restricted when normal consent is off.

## Earlier direction — 2026-10-06

The coordinated order is upstream activation, fresh normal consent with OUVRO
delivery still off, then separate approval of the two new submissions before
OUVRO delivery activation. Publication and consent alone do not authorize sending.

**Why:** The approved handoff expressly separates these approvals. Coupling
consent availability to delivery forced premature activation.

**How to apply:** Preserve a consent-only phase; verify that it cannot dispatch
or enroll paused records for automatic release. Do not change pilot settings or
storage permissions to bypass that order.

The owner reports the established mobile submissions already work reliably for
photos, video and audio, including both réserves and défauts. The requested
addition is only wiring the existing room selector to those existing submissions.
They explicitly want the parallel browser capture method retired and the
established workflows retained.

**Why:** The owner says they have had no problems with the original submissions;
the separate authorization/upload pipeline expanded the work beyond their goal.

**How to apply:** This supersedes continued development or testing of the separate
capture pilot. Coordinate the smallest room-read and room-field contract with
ARCHIDOC; distinguish reference text from a stable room relationship. Plan
dependency-aware removal of redundant code without deleting evidence/drafts,
dispatching queues or weakening access controls. Implementation authorization
does not authorize production activation or replay.

The 2026-10-06 ARCHIDOC handoff confirms the reset uses exact room-reference text
in the established location field, not a rename-safe room relationship. Pilot
cleanup must be coordinated with equivalent project authorization on retained
routes; integration-key authentication plus project existence alone is not equivalent.

**Why:** ARCHIDOC explicitly identified that authorization gap and had made no
runtime cleanup changes at handoff. Simplifying media delivery does not authorize
removing the project-access boundary.

**How to apply:** Keep room-read authorization; do not unblock legacy writes
before the coordinated access check is ready. Preserve paused pilot evidence.

The subsequent ARCHIDOC credential handoff specifies the existing user OAuth
token as Bearer authorization plus the backend-only integration key in
X-OUVRO-API-Key for normal writes, with projectId on upload authorization.
Explicit captures:write consent must survive pilot retirement; room-read
consent alone never authorizes writes. Storage PUTs receive neither credential.

**Why:** At contract handoff, ARCHIDOC had not implemented endpoint enforcement.
Development readiness alone does not establish published production readiness;
removing capture consent altogether would broaden room-only permissions.

**How to apply:** Prepare against the contract but gate active cutover on verified
upstream implementation, including current project permission, token-derived
identity and attachment ownership. Account for shared upload consumers without
a key-only fallback. This handoff does not authorize releasing old queues.

Require fresh normal-flow write consent rather than reusing a browser grant
bound to the single-photo test.

**Why:** The owner's previous consent was bounded to that test; retiring the
test controls is not permission to expand that grant into routine submissions.

**How to apply:** Preserve room-read connectivity and old evidence, but obtain
explicit normal write consent before activating general submission.

## Earlier scope (historical)

The later 2026-10-05 handoff authorizes exactly one NEW photo défaut from the
normal published browser workflow, with ordinary title, Minor severity, blank
location/contractor, and a deliberate send after local saving. Keep general
delivery off; no Incognito, storage clearing or automatic uncertain retries.

**Why:** ARCHIDOC reports ordinary titles and fresh UUIDs accepted in disposable
database tests with substituted storage. That confirms the contract, not a real
production photo transfer. Its login recovery/cache changes were still unpublished
in this handoff, and the original iOS CSRF failure was not proven resolved.

**How to apply:** Use a fresh release-wide nominated UUID without reusing or
rewriting older drafts. Stop after a failed/uncertain attempt for reconciliation.
Require explicit upstream login publication confirmation before phone instructions
are treated as ready to execute. Verify actual photo and record through ARCHIDOC,
not just a receipt. This narrower authorization supersedes general-rollout requests.

On 2026-10-05 the owner replaced the manual one-test-screen process with a request
for the normal OUVRO browser photo-backed défaut workflow. New normal captures
must not have test-only wording or forced TEST prefixes. Native-mobile work,
réserves, other modules and bulk sending are explicitly excluded.

**Why:** The owner wants engineering-led diagnosis and automated verification,
not another prolonged screenshot-by-screenshot pilot. On 2026-10-06, the owner
explicitly said they would roll back and abandon room integration if it could
not be resolved quickly. Treat this as a limit on open-ended troubleshooting,
not authorization to perform a rollback. The upstream endpoint is
still pilot-scoped, and Incognito login is not a permanent solution.

**How to apply:** Preserve old records, explicit write consent, project/account
restrictions, local-first saving and duplicate protection. Never silently send
old queues. Coordinate normal-delivery permission with ARCHIDOC; do not infer it
from pilot activation. Diagnose normal-browser CSRF and local-save failures with
sanitized evidence, not assumptions about cache, cookies or private browsing.
Storage/CORS changes require demonstrated need and separate approval.

On 2026-10-04, after confirming the shared room picker worked, the owner said
“agreed, build it” to a controlled test: enable delivery for the existing approved
account/project, create one clearly labelled défaut with one photo and selected
room/detail, and verify the saved record in ARCHIDOC.

**Why:** This explicitly advances beyond the earlier rooms-only scope. Do not
keep asking whether capture-test implementation is wanted.

**How to apply:** Build the bounded test without enabling unrelated queues or
users/projects. Use the delegated browser/BFF write contract, not the native
room-read grant or legacy intake. User publication remains separate; successful
submission is not proof of the saved photo/classification/location. A single
fixed release-wide capture ID must survive reconnection and replay, rather than
allowing a fresh test on each session. Changing that ID expands the test.

The owner subsequently explicitly authorized activating OUVRO's existing browser
pilot for exactly one non-sensitive JPEG défaut, with fresh capture consent and
no automatic sending. They reported ARCHIDOC's production capture pilot enabled.

**Why:** This supersedes the earlier capture-disabled preparation boundary for
this one test; do not ask again whether activation is authorized.

**How to apply:** Preserve the existing approved account/project and nominated
test ID. Keep all other records paused and storage permissions unchanged.
Require explicit user sending; prior capture grants must not silently satisfy
fresh test consent. Owner-reported upstream activation does not itself prove
photo upload or saved-record readback.

The current room-label connection work excludes photo uploads, storage/CORS
confirmation and cleanup. They are not prerequisites for reading rooms.

**Why:** The owner's 2026-10-04 ARCHIDOC handoff narrowed the immediate goal to
opening an authorized project and seeing its correct room labels, with no
additional infrastructure burden.

The owner explicitly selected “Finish room labels only” on 2026-10-04 after
being told that production DQE/document routes are deliberately blocked.

**Why:** This resolves the handoff's ambiguity about preserving document access:
the owner chose not to extend this production pilot to projects/DQE/documents.

**How to apply:** Reuse existing project-scoped ARCHIDOC authorization, keep
capture/delivery disabled, and leave the production DQE/document restrictions
intact. Do not make DQE/document verification a prerequisite for finishing rooms.
Do not claim ARCHIDOC is still cleared for another publication:
the handoff says its previous approval was invalidated by subsequent changes;
renew upstream release checks only if an upstream publication becomes necessary.

The owner subsequently approved building a true read-only Rooms screen in the
normal mobile app, including narrowly scoped native authorization for the
already approved account/project.

**Why:** On 2026-10-04 the owner said “build it” after the plan explicitly
identified the capture-dependent entry point and blanket native rejection.

**How to apply:** Native room-read implementation is now in scope; a Safari
shortcut is not the requested replacement. Preserve exact account/project/client
and scope verification, all capture/delivery restrictions and the user-controlled
publication step. Live discovery advertising device authorization is not proof
that the owner's device has completed consent or loaded the new bundle.

For the bounded restricted-photo release/test, the owner accepts proceeding without a viable OUVRO production backup. Do not keep requesting that waived evidence as a prerequisite.

**Why:** On 2026-10-04 the owner reported enabling backups with seven-day retention, stated that no viable backup was ready, and explicitly authorized continuing without one. Retention configuration is not proof of a usable restore point.

**How to apply:** Record this as an accepted recovery risk, not a verified backup. It is not a standing waiver for later releases and does not waive storage/CORS checks, expand the test scope, or remove the separate publication and staged activation boundaries.

The web pilot authenticates the approved ARCHIDOC subject and project, not a separate OUVRO account. Do not add an independent OUVRO login as a pilot prerequisite.

**Why:** On 2026-09-30 the user explicitly simplified the scope after confirming OUVRO has no independent login. OAuth initiation is not proof of account identity; identity is established by authenticated introspection after exchange.

**How to apply:** Preserve the default-disabled server restriction and development/native separation. Development implementation approval does not authorize production schema changes, publishing or activation. The eventual pilot covers connect, room reads, disconnect and reconnect only; captures require separate approval. Retrieve actual identifiers from the approved handoff, never from memory.

The owner-approved normal live-app scope now includes capture submissions, still restricted to the existing approved account and project.

**Why:** On 2026-10-02, after confirming production room labels, the owner explicitly selected “Include capture submissions” with the understanding that live testing creates real ARCHIDOC records.

**How to apply:** Prepare scoped capture access rather than removing all production restrictions. This does not establish that room-read OAuth scope authorizes writes, approve unrestricted users/projects, or authorize agent-generated production test records. Publication remains a separate user action.

Do not use a room-read grant, a successful introspection, or the backend integration key alone as delegated capture-write consent.

**Why:** ARCHIDOC's 2026-10-02 inspection explicitly distinguished identity verification from write authorization. It reported no delegated project-details contract and no delegated write scopes; legacy intake and media routes did not enforce the required account/project ownership boundary. This was source inspection, not live verification.

**How to apply:** Coordinate explicit project-read and capture-write authorization with ARCHIDOC before enabling the normal production app. Bind uploads and attachments to the authorized account/project server-side, and require fresh consent for newly added permissions rather than silently upgrading existing read grants.

The subsequent restricted-photo handoff supplies the target replacement contract, but reports ARCHIDOC's implementation as local, unpublished, and not approved for live submissions.

**Why:** The owner supplied ARCHIDOC's dedicated browser/BFF photo-pilot contract on 2026-10-02. It explicitly supersedes generic uploads and legacy snag intake for this release.

**How to apply:** Require fresh explicit consent for rooms-read, projects-read and captures-write together; do not upgrade existing read grants. Restrict both backend dispatch and queues to one photo, défaut/réserve, manual text and optional exact room text for the approved account/project. Preserve excluded pending records paused, with no legacy fallback. Never persist upload tickets in browser storage. Review abandoned private-upload retention separately before publication.

A capture-pilot réserve is an unlinked architect-side draft, not a formal reserve attached to an existing PV. Manual contractor text does not establish contractor-registry identity.

**Why:** ARCHIDOC explicitly limits the business meaning of this create-only pilot; signed or terminated PVs must not be mutated.

**How to apply:** Use accurate UI wording and acceptance criteria. Do not imply formal PV linkage or broaden this release to contractor-directory operations.

Publishing and enabling capture are separate approvals on both systems. An upstream disabled-pilot response is an administrative stop, not a transient outage or a request for fresh consent.

**Why:** ARCHIDOC added a default-off gate specifically to permit coordinated publication without enabling capture permissions. Repeated retries or automatic consent would defeat that release boundary.

**How to apply:** Preserve queued content and retry budgets while disabled. Treat retention proposals as proposals until the owner approves them; approval alone does not implement cleanup.

ARCHIDOC's 2026-10-03 final handoff records the owner's bounded retention exception:
the synthetic and single live JPEG, plus orphan copies from failed attempts, may
remain private until separately approved cleanup. General retention periods remain
unapproved and there is no automatic deletion guarantee.

**Why:** This explicit exception removes automatic cleanup as a prerequisite only
for the bounded test, not for a wider rollout. It does not approve publication,
activation or uploads.

**How to apply:** Keep normal OUVRO queue delivery disabled during fresh consent
and the separately approved synthetic storage check. Require separate delivery
approval for the single live test; do not send unrelated pending records.

The owner subsequently authorized normal-flow delivery for two new manual
CLIVE GARDEN test records: one réserve and one défaut, with a room and photo.

**Why:** On 2026-10-06, after the phone showed recorded consent with delivery
disabled, the owner explicitly approved enabling the two-record live test.

**How to apply:** This supersedes the delivery-off instruction only for this
bounded acceptance test. Do not send records on the owner's behalf, release
old queues, replay failed records, clear evidence, or enable unrelated workflows.
Do not imply the global normal-write switch itself enforces a two-record quota.

Bounded normal-flow test records must stop after any failed or interrupted
delivery attempt, including native-file transfer failures.

**Why:** A network error does not establish whether storage or ARCHIDOC accepted
part of an operation. Generic queue timer/reconnect/restart retry behavior can
silently replay a test even when the user obeys "do not press Retry."

**How to apply:** Require reconciliation and separate retry authorization before
releasing attempted delegated records. Preserve their IDs, media and error
evidence. Check automatic retry triggers as well as explicit Queue buttons.

The owner accepted the normal réserve/défaut room-label workflow on 2026-10-07.
Do not request further live acceptance submissions or repeat either successful
test. Location remains reference text, not a structured room relationship.

**Why:** ARCHIDOC's read-only checks verified both classifications, exact room
text, readable stored photos and the corrected Queue ID. The missing défaut
title was confirmed by the owner as intentional omission, not a defect.

**How to apply:** Limit remaining work to coordinated removal of the redundant
photo pilot. ARCHIDOC must confirm its cleanup release live before OUVRO
publishes matching retirement. Keep normal forms/authentication/media and
duplicate protection unchanged. Preserve historical drafts, queued media and
failed-attempt evidence without migration, dispatch or deletion. Retain the
approved account/project limits and keep unrelated workflows blocked; retiring
capture-pilot code does not authorize a broader rollout.
