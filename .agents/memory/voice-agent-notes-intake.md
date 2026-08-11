---
name: Voice agent & notes intake
description: Durable policies for the voice command pipeline and ARCHIDOC dependencies not yet live
---

- Project notes depend on an ARCHIDOC intake route that ARCHIDOC has not deployed. Notes wait in a protected state that must never increment retry counts or surface as failure on transient errors; only a definitive payload rejection may fail a note.
- **Why:** the wait can last indefinitely; exhausting the retry cap would strand notes and alarm users about something outside their control.
- Voice commands recorded offline hold raw audio only; nothing auto-executes — a user confirmation is always required. Queued entries are removed only after the confirmed record is created, and always execute under the project they were recorded for, not the currently opened one.
- **How to apply:** copy raw audio into durable storage *before* releasing the recorder file; for any future "external dependency not live" queue, reuse the protected-waiting pattern and smoke-test the remote route live before assuming it deployed.
