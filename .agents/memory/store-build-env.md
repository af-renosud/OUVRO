---
name: Store builds lack Replit env
description: App Store/TestFlight builds compile on Expo's servers without Replit env vars; client needs built-in server defaults.
---

App Store/TestFlight builds created by the Publishing "Launch to App Store" wizard compile on Expo's
servers, not in the workspace, so EXPO_PUBLIC_* values from Replit's env are absent. The client
therefore keeps built-in defaults for the published OUVRO server and ARCHIDOC's public origin.

**Why:** Without them the store app opens but cannot reach any API (found 2026-10-25 when the
user moved off Expo Go after Expo Go jumped to SDK 58).

**How to apply:** If the production domain or ARCHIDOC origin changes, update the defaults too.
Launch build logs live in the Expo account (renosud), not in Replit deployment builds; at that
date the account had no Expo project, meaning the first launch failed before any build was created.
