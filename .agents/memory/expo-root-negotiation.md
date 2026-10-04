---
name: Expo root content negotiation
description: Browser pilot routing must preserve native manifest requests.
---

Treat the production root URL as both a browser document and an Expo Go
manifest endpoint. Browser-only redirects must defer native platform requests
and vary their response on the platform header.

**Why:** Activating the browser capture pilot redirected iOS Expo Go to HTML,
producing “Failed to parse manifest JSON” even though the manifest itself existed.

**How to apply:** Test root requests for iOS, Android and ordinary browsers
whenever changing landing pages or activation redirects. A healthy browser page
does not establish that native launch still works.