# Mobile room readiness — 4 October 2026

> Historical evidence, not current release instructions. Do not repeat the
> consent, publication or device checks below without a new demonstrated need.
> See [current guidance](normal-submissions-current.md).

## Latest result: iPhone connection confirmed; shared picker implemented

After publication, the owner supplied an iPhone screenshot showing five real
room labels in the native Rooms tab. Native connection and room retrieval are
now confirmed; the earlier device-check caveats below are historical.

The same controlled room dropdown is now used in Rooms and in SnagDetails for
both défaut and réserve. Selecting, changing, clearing, closing and exact
reference display were browser-tested with synthetic fixtures at phone size.
Logout during a delayed refresh cleared both selection and rooms permanently.
Rooms selection is explicitly temporary; it creates no record.

The capture form preserves manual location detail and the existing roomSelection
payload. Invalid or cross-project selections are cleared. Thirty room-reference,
room-route and snag tests passed, as did TypeScript and both production-mode
iOS/Android exports. Focused lint has zero errors and three hook warnings.

The capture form itself was inspected in source, not browser-driven: its Projects
entry was blocked by the existing web-only CORS failure, and the tester did not
start a real capture. No saved-record readback or live upload is claimed.
Publish the new frontend to make the shared picker available on the iPhone.
No backend authorization or production delivery settings changed.

## Verdict

This section records the pre-implementation assessment. The owner subsequently
approved implementing native room reads; see the implementation update below.

**No-go for a rooms-only test inside the native picker. Republishing unchanged
code will not fix this.** The approved Safari room-list page is already verified
by the owner. Continue using that page; no further publication is required for
the verified browser path.

## Evidence

- Project documentation specifies Expo Go, not a standalone installation.
  The published iOS and Android manifests both report version 1.0.1, built
  2026-10-04T11:48:10.925Z, with deployment bundle prefix 1791114490925-174.
  The published iOS bundle was fetched successfully and contains the room-query
  identifier and “No media captured” guard. The exact device-loaded/cached
  bundle is not accessible and has not been independently identified.
- The native picker lives in SnagDetails. This screen requires both an active
  capture mode and nonempty media. Photo/video/audio capture screens are its
  navigation entry points. There is no production standalone read-only room
  entry in the navigator. The dedicated native test screen is development-only.
- Native requests use their own securely stored OAuth grant; Safari's server
  cookie/session is not a native grant. The production OAuth router rejects
  native Bearer requests with PILOT_WEB_ONLY before upstream introspection.
- Read-only production probes using a deliberately synthetic Bearer value
  returned HTTP 403 PILOT_WEB_ONLY from both /api/auth/archidoc/status and
  /api/project-rooms. No real token was accessed and no OAuth flow was started.
  This confirms the deployed transport restriction, not real-user authorization.
- The owner's Safari screenshot independently confirms five rooms for the
  approved browser account/project.

## Next action

Keep using the verified Safari room page. If an entry from the normal mobile
app is desired, the smallest separately approvable addition is a read-only
shortcut opening that existing page in the system browser. That would require
an OUVRO change and refreshed distribution, not a new native authorization
policy or an ARCHIDOC publication. It must be described as a browser handoff,
not a native room picker or shared native grant.

A true in-app native picker needs separate authorization-policy approval and a
read-only entry independent of capture. Neither is implemented or approved by
this assessment. Do not disable the production pilot boundary to enable it.

No application code, settings, schema, captures or credentials changed.
No publication, upload, device test or new native build was performed.

## Subsequent implementation

The owner approved the native rooms-only plan and requested implementation.

- A standalone Rooms tab now provides a read-only list without project browsing,
  capture mode, media or capture submission. Its capture button is hidden.
- A no-store bootstrap exposes only whether the production pilot is enabled and
  its pinned project. No account identity, session or room content is exposed.
- Native Bearer access is allowed only for project-scoped status and rooms under
  the enabled pilot. Every read verifies the native client, exact room-read
  scope, current token validity and the approved subject/project. Browser
  start/callback/pilot/logout routes are not opened to native Bearer requests.
- The native device-code flow remains mounted when the app returns from the
  external consent browser. Room labels are cleared on access loss, disconnect
  and backgrounding, and stale list responses are discarded.
- Production settings, database schema and capture/delivery permissions were
  not changed.

### Verification and release boundary

211 focused server OAuth/pilot/capture-boundary and native OAuth protocol tests
passed. TypeScript and the server production build passed.

Production-mode Expo exports succeeded for both iOS and Android. Focused lint
has no errors (two generation-ref cleanup warnings in the new screen).
The Expo web browser pass used explicit synthetic API fixtures: Rooms was
accessible despite the separate Projects CORS failure, showed label/reference
fallback, hid the capture button, refreshed, and cleared labels on logout without
restoring a deliberately delayed response. The disabled bootstrap state was also
verified. These fixtures are not evidence of a real native grant.

After that pass, initial room reads were deferred until connected status is
confirmed, and refresh is disabled until connected. This prevents an eager
unauthenticated room read from cancelling pending device consent. TypeScript,
focused lint and both production-mode native exports passed on the final source.

The live ARCHIDOC discovery document advertises device-code and refresh-token
grants and the room-read scope. No live OAuth flow was initiated: native client
registration, successful owner consent and the actual phone-loaded bundle still
require a post-publication device check.

Publish OUVRO using its existing build, which rebuilds Expo iOS/Android bundles
and the backend. Reload the published entry in Expo Go, open Rooms and complete
the explicit ARCHIDOC connection for the approved account/project. Do not infer
success from the previously verified Safari page. No ARCHIDOC code change or
publication has been established as necessary.