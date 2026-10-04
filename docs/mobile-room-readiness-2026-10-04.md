# Mobile room readiness — 4 October 2026

## Verdict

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