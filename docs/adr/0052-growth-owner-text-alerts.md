# ADR-0052: Growth owner text alerts, on CustomerReady's own campaign, behind one send seam

- Status: **Proposed** 2026-11-10, pending Brendan on the PR (labels approval: migration,
  approval: billing, approval: legal, approval: visual). Migration 0052 is NOT APPLIED.
  `GROWTH_SMS_ALERTS_LIVE` is false.
- Date: 2026-11-10
- Related: issue #68, issue #11 and ADR-0049 (numbers, forwarding, the Twilio adapter), issue #12
  and PR #158 (client texting, the missed-call "press 1" text, ADR-0050), PR #160 (0051),
  issue #74 (Privacy and Terms SMS terms), issue #62 (plan gating), ADR-0004, ADR-0005, ADR-0017,
  INV-1, INV-2.
- Numbering: 0050 is #158's and 0051 is #160's (product decision on PR #157), so this is 0052,
  for both the ADR and the migration.

## Context
Brendan decided on Oct 24, 2026 that Growth includes a text to the owner for each new request.
Launch is call only, so the main trigger is a missed call. Owner alerts run on CustomerReady's own
campaign on the HoundStackISV primary brand (The North Consulting LLC).

The same issue also asked for a one-text reply to a missed caller. Product decided on PR #157 that
#158 owns that text: its prompt, its consent record and its send path. #157 first built its own,
and removed it.

## Decision
1. **One send seam, one channel.** Every owner alert goes through `SmsSender`
   (`src/lib/providers/telephony/sms.ts`): `campaignApproved({ kind: "platform" })` and
   `send(request)`. The only channel is `platform`, CustomerReady's campaign. Until the real sender
   is wired the seam is unwired and fails closed: no campaign is approved, and every send refuses.
   No second Twilio client is added.
2. **Alerts are claimed before they are decided.** `owner_alert_log` holds one row per tenant,
   trigger and ref, inserted `pending` first, so the dial and machine-detection callbacks for one
   call cannot both send. The cap (20 a day) and the 24 hour repeat-caller rule count sent and
   pending request alerts. The day is the business's local day. The opt-in confirmation is a row of
   its own trigger and does not count.
3. **Consent.**
   - The owner's opt in is a `consent_grants` row of the new class `sms_owner_alerts` and an
     `action_log` row naming it. The evidence is the statement plus the Terms and Privacy links
     shown beside it.
   - The settings row carries the number, the SHA-256 of that evidence, the time and the IP.
   - STOP revokes the grant and logs it. START writes a new grant with the new method
     `sms_keyword`, which is allowed only for this class.
4. **The opt-in words are the repository's pinned checkbox wording.** The statement is built
   from `SMS_LINES` in `src/app/_lib/legal/tenant.ts`, whose cap comment says it "must match the
   opt-in checkbox (#68)", and from the Terms' own "Alerts to you" sentences. A test finds every
   line word for word in docs/legal/terms.md. The Terms (https://customerready.app/terms) and the
   Privacy policy (https://customerready.app/privacy) are linked right after it, outside the
   label.
5. **Growth gets a number through #11's code.** `trackingNumberAllows` admits Growth when both
   flags are on: the number, its forward and its site swap. The call log, report and recording stay
   Command only (`callTrackingAllows`).
6. **A downgrade never drops a call.** A tracking number whose tenant is no longer on a plan
   that tracks calls, or whose plan cannot be read, answers with a bare forward to the owner's own
   phone (`plainForwardTwiml`): nothing is logged, detected or recorded. Only a number no tenant
   holds is rejected. This fixes #154's voice handler, which rejected those calls.
7. **The missed-call "press 1" text is not here.** The dial callback carries a `TODO(#158)` to
   call #158's exported `onDialEnded` once it lands and widen its gate to Growth.
8. **Consent evidence restricts deletion.** `owner_alert_settings` is `on delete restrict` from
   tenants, as `consent_grants` is.

## Consequences
- Nothing sends until the real sender reports the CustomerReady campaign approved, even with the
  flag on.
- The postgres store for 0052 is not written. Postgres mode refuses every call, as 0049's does.
- The quote form trigger exists behind `LEAD_CAPTURE_LIVE`.
- The wording stays draft pending the compliance officer (`GROWTH_SMS_COPY_STATUS`).
