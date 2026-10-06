# OUVRO publication readiness — 6 October 2026

## Decision
Ready for user-initiated publication with delivery disabled. This is not live
acceptance or permission to activate writes. No application source, production
configuration, credentials, storage permissions or queues were changed by this
readiness check.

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
