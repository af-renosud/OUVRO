# OUVRO publication readiness — 6 October 2026

## Decision
Ready for user-initiated publication with delivery disabled. This is not live
acceptance or permission to activate writes. No application source, production
configuration, credentials, storage permissions or queues were changed by this
readiness check.

## Consent-only correction (supersedes the original candidate)
The corrected source separates consent from delivery and needs a new publication:
- `ARCHIDOC_NORMAL_CONSENT_ENABLED=true` allows fresh normal consent with delivery
  off. It does not permit upload/submission authorization.
- `ARCHIDOC_NORMAL_WRITES_ENABLED` remains the separate delivery gate.
- Status reports consent availability, verified write consent, and delivery
  availability separately. The normal form states when consent is saved but
  sending is disabled.
- Records saved while delivery is off are not enrolled for later automatic
  dispatch; old records and unrelated queues remain held.
- 119 targeted regression checks passed, including consent-only browser callback,
  native consent/refresh and denial of all retained write paths.
- The corrected isolated production build passed for iOS, Android, all 28 assets,
  manifests and server. No production settings were changed or live consent run.

After user publication and live version verification, obtain explicit upstream
activation approval. With ARCHIDOC enabled and OUVRO delivery still off, enable
only OUVRO consent and obtain fresh consent. Then obtain separate authorization
for the two NEW submissions before enabling OUVRO delivery. Pilot removal waits
for successful readback acceptance. Do not treat this source correction as
approval to change either production gate.

## Evidence
- Deployment service confirms an existing successful public VM deployment at
  https://site-scout--clivegpalmer.replit.app. That does not prove this candidate
  is published.
- Existing publish command builds static Expo assets then the server, and runs
  the production server. No deployment configuration change was needed.
- An isolated production build using copied dependencies and imported assets
  passed for iOS, Android, all 28 assets, manifests and the server. Production
  public-domain URLs were used and development OAuth flags excluded.
- The initial isolated-copy attempt omitted an imported image; copying the
  existing image assets resolved it. No source fix was needed.
- Current production normal-write switch is absent (default-off), capture
  dispatch and normal-photo switches are false, and OAuth pilot protection
  remains true. No switches were changed.
- Platform schema comparison reports no changes, destructive statements or
  warnings. No migration was run.
- Previous normal-flow regression results remain applicable: application source
  has not changed during this readiness check. This is not a new live OAuth test.

## Next
1. User publishes OUVRO with these disabled settings.
2. Confirm that exact OUVRO release and ARCHIDOC's matching approved release
   are live before coordinating activation.
3. Obtain fresh approved-account/project consent and separate authorization for
   one NEW réserve and one NEW défaut from the normal mobile form.
4. ARCHIDOC checks saved location and opens the actual attachments.

Do not switch off pilot settings to reach the normal endpoints. Do not release
annotation, DQE, observation or other legacy queues. Shared upload authorization
support is not approval for their metadata/archive workflows. Old captures,
drafts and evidence remain untouched. Pilot removal and wider workflow cutover
remain open pending acceptance.
