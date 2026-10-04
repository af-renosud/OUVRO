# Room-label connection review

## Scope

Rooms only: existing project-scoped authorization, no photo uploads, storage
configuration, cleanup, permission changes or production setting changes.

The owner explicitly confirmed “Finish room labels only” on 4 October 2026.
Production DQE/document restrictions remain intact; their browser verification is
out of scope and is not a release prerequisite for this room-only work. Use the
existing authorized browser room pilot without entering the capture flow.

## Findings and minimal changes

The client already maps ARCHIDOC project_id (falling back to id) into the project
used by navigation and the room request. The backend already uses the dedicated
authorized room endpoint, and parsing already accepts plain labels and empty
floor/room-number metadata. No evidence established a broken upstream room
endpoint or an incorrect project mapping in the supplied contract.

The React picker lacked explicit selected-room reset when navigation reuses the
screen for another project. It also treated cleared access as an ordinary empty
list in its empty-state text. Added project-change reset, access-loss error state,
and suppressed offline-copy text after access loss. Picker labels and the browser
room pilot now display name with exact-reference fallback; selection keys and
saved references remain unchanged.

## Verification

- 245 focused OAuth, room, DQE and project-file tests passed.
- Type check passed after correcting optional selected-room name handling.
- Lint: zero errors, 57 existing warnings.
- Server production build passed; Expo web compiled and loaded in the browser.
- Browser pilot with explicitly intercepted synthetic API responses displayed
  SALON, Bureau and blank-name reference fallback. Empty lists differed from
  401/403 errors; logout cleared labels and late pre-logout responses stayed
  discarded.
- Live read-only OUVRO bootstrap returned HTTP 200, enabled true, connected false
  in a new unsigned-in request. Live capture status returned HTTP 200, enabled
  false. Production capture and dispatch settings remain absent/off.

## Not verified / not complete

There was no authorized ARCHIDOC session in the test browser: real project room
labels have not been verified this turn. The development pilot intentionally
returns PILOT_NOT_AVAILABLE outside its production policy.

The main React app loaded through Expo web, but its external project request
encountered a cross-origin failure. Synthetic project data allowed entering the
hub, but DQE did not open with that empty fixture and Documents showed Failed to
fetch. These observations do not establish a regression or successful DQE/document
access; those paths were not changed. The React room picker itself was not reached
without entering capture, so its selected-room reset was inspected in source but
not browser-verified.

No OAuth initiation, upload, capture, production write or publication occurred.
Changed UI code requires OUVRO publication for live verification, plus an
authorized existing browser session. No ARCHIDOC publication is required by this
handoff. Do not describe the end-to-end owner goal as completed until actual
authorized labels and the relevant UI paths have been verified.