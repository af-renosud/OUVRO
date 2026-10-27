---
name: iOS video preview loading
description: Keep local video source loading off the iOS main thread.
---
Create an empty stable video player and load recording sources with `replaceAsync`, rather than constructing a new player with the video URI during render.

**Why:** The installed Expo video library explicitly warns that synchronous iOS asset loading can freeze the UI. A user reported a roughly two-minute freeze just after stopping a recording; healthy server requests cannot establish the mobile cause.

**How to apply:** Keep this constraint when changing previews. A successful build or source-level regression guard does not prove physical-device responsiveness; distinguish mitigation of this known risk from a confirmed incident root cause.
