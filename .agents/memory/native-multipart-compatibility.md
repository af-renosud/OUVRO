---
name: Native multipart compatibility
description: Expo native fetch and browser upload tests exercise different file representations.
---

Verify multipart uploads against the installed Expo native encoder, not only browser fetch or mocked upload responses.

**Why:** Expo's default native fetch rejects legacy React Native `{uri, name, type}` parts with `Unsupported FormDataPart implementation`, while the browser Blob path succeeds. Type casts do not adapt the runtime representation.

**How to apply:** Use a supported Blob or byte-backed file interface, preserve filename/MIME separately from opaque durable storage paths, and test actual multipart bytes. JavaScript export and encoder tests do not replace real-device camera and upload acceptance.
