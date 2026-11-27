---
name: Publish depends on Expo servers
description: Why a publish build can fail with "manifest HTTP 500" even though bundles built fine.
---

The publish build fetches iOS/Android manifests from the local Metro, and Metro builds them by calling Expo's servers with the Expo account (the build refuses anonymous manifests, so offline mode is not an option). On 2026-11-27 a publish failed with "iOS/Android manifest: HTTP 500" alongside Metro "Unexpected token 'u', \"upstream c\"... is not valid JSON": an Expo-side outage, not a code problem. Expo was reachable again minutes later.

**Why:** Easy to misdiagnose as a code regression because bundles still compile.

**How to apply:** If manifests 500 while bundles succeed, check Expo reachability and retry publishing before changing code. The build script now retries 5xx manifest responses with backoff.
