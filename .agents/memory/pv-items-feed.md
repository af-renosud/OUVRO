---
name: Réserves & défauts read-only feed
description: Scope and rules for showing ARCHIDOC's per-project réserves/défauts (pv-items) feed in OUVRO.
---
ARCHIDOC is adding a read-only per-project feed of réserves and défauts (pv-items) with a separate per-file temporary-link endpoint. It uses the server-held Bearer integration key only: no user login, no OAuth, and the key never goes in the app.

**Why:** ARCHIDOC asked for the same authority model as F&F, rooms and snag submission. The endpoints do not exist until ARCHIDOC publishes, and ARCHIDOC locks the contract once OUVRO agrees it.

**How to apply:** Make no edit, resolve or status controls. Treat 503 as retryable, never as an empty list. Fetch media links fresh each time and never cache them. Use local_id to avoid showing OUVRO-captured items twice. Do not run live production checks before ARCHIDOC confirms publication.
