---
name: Room-query revocation without refetch loops
description: Revocation must not destroy an actively observed room query or recursively invalidate cancelled reads.
---

Cancel room reads and remove inactive cache entries, but do not remove an
actively observed room query as part of handling that query's authorization
failure. A CANCELLED read must not invalidate access a second time.

**Why:** Removing the active query makes its React observer recreate and fetch
it on rendering. An unavailable grant then drives repeated status requests and
generation changes, cancelling the separate connection checks and preventing
the user from reaching consent. Generic HTTP 200 logs do not prove a connected
status; disconnected status responses also return 200.

**How to apply:** Retain the cancelled active query identity, mask room data on
access loss, remove inactive cached queries, and retain generation/identity
checks. Test that observer updates do not restart a denied read.
