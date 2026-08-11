---
name: Offline queue items must never persist without a projectId
description: Why enqueue-time project validation + a repair path exist for all five offline queues
---

Rule: every offline queue add path (observations, snags, DQE, tasks, annotations)
must validate projectId via `requireProjectId` before copying media to durable
storage; the Queue screen offers "Assign project" repair for legacy broken items.

**Why:** ARCHIDOC rejects any intake without projectId, so an item enqueued
without one fails forever ("projectId is required" / "Missing required field:
projectId", shown as "Unknown Project"). Root suspicion: ARCHIDOC project
payloads with unexpected id keys map to `id: ""` (mapRawProject fallback),
passing truthiness checks.

**How to apply:** any new capture/queue type must reuse the project-guard
helpers. Tasks only sync from the "accepted" state — a repair/retry that resets
a task to "pending" strands it; restore "accepted" when a transcription exists.
