# Two-capture development verification

> Historical bounded authorization, not permission for new tests or replays.
> Normal-flow acceptance is complete; see [current guidance](normal-submissions-current.md).

The approved 29 September 2026 handoff permits exactly one synthetic réserve and
one défaut in the existing integration project, plus one controlled replay each.
No production activation, media upload, or real project capture is authorized.

## Operator flow

In Expo Go, open Settings → Development → ARCHIDOC development test.
Verify connection and read the two rooms. The fixture-only controls then allow
one confirmed submission per type, explicit same-ID retry after uncertain results,
one controlled replay per successful capture, and copying a sanitized report.

These controls exercise mobile-to-backend authentication, exact reference mapping,
submission and idempotency. They do **not** exercise the ordinary capture picker
or normal offline queue. Those paths must not contain the synthetic project.

## Isolation and durability

The backend accepts only the approved native identity and project, verifies the
real room references, and attaches its integration key to the pinned development
submission URL. It does not infer upstream write permission from room OAuth.
Original payloads and IDs are persisted before sending, outside the normal queue.
There is no production fallback or automatic retry.

State is stored under `.local/dev-capture-harness/` and must be retained for all
retries and readback. Do not delete or reset it to repeat a test. Serialization
supports only **one development backend process**, not multiple instances.
Malformed or incomplete state fails closed.

## Evidence boundary

Mocked tests cover isolation, authentication, payloads, persistence and retries.
No live captures were submitted during implementation.

The user subsequently supplied the iPhone submission report: both creates returned
201 and both controlled replays returned 200 with the same saved IDs. The user
then relayed ARCHIDOC's PASS confirmation from a read-only query after checking
database identity `archidoc-dev`. Observed persisted records:

- Réserve ID `157`, sourceId `6f632f5e-e626-427f-93be-e79b8ab1c100`:
  `RDC.01.Test room`, `inPvReception: true`.
- Défaut ID `158`, sourceId `d0b34d32-b197-4ead-82ca-947dfcfd2a68`:
  `ETG.02.Test office`, `inPvReception: false`.
- Both belong to `ouvro-dev-integration-project`.
- Exactly one record per sourceId; no additional records from replays.

This completes the approved two-capture development test. The persisted-value
evidence is ARCHIDOC's reported verification, not a database query run by OUVRO.
Leave the records and durable harness state in place; do not submit or replay
again. No production readiness is implied. Ordinary picker/offline queue device
coverage and native lifecycle/Android checks remain separate.