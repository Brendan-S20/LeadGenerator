# ADR-0050: Growth owner text alerts and the missed-call instant reply, behind an SMS seam #12 fills

- Status: **Proposed** 2026-11-10, pending Brendan on the PR (labels approval: migration,
  approval: billing, approval: legal, approval: visual). Migration 0050 is NOT APPLIED.
  `GROWTH_SMS_ALERTS_LIVE` is false.
- Date: 2026-11-10
- Related: issue #68, issue #11 and ADR-0049 (numbers, forwarding, the Twilio adapter), issue #12
  (subaccounts, two-way SMS, suppression, STOP, HELP, START, metering), issue #74 (Privacy and
  Terms SMS terms), issue #62 (plan gating), ADR-0004, ADR-0005, ADR-0017, INV-1, INV-2.
- Numbering: 0050 follows 0049 on the #11 branch this work is stacked on. If #12 also takes 0050,
  whichever merges second renumbers (the migration and this file), and the shape tests name the
  file so the collision fails loudly.

## Context
Brendan decided on Oct 24, 2026 that Growth includes a text to the owner for each new request and
one text back to a customer whose call was missed. Launch is call only, so both are built around
calls. Owner alerts run on CustomerReady's own campaign on the HoundStackISV primary brand (The
North Consulting LLC). Replies run under each client's secondary brand, from its tracking number,
in its own subaccount. #12 builds all of the sending stack in parallel; #68 must not duplicate it.

## Decision
1. **One seam.** Every text goes through `SmsSender` (`src/lib/providers/telephony/sms.ts`):
   `campaignApproved(channel)` and `send(request)`, with two channels that never mix, `platform`
   and `client`. The app layer adds `isSuppressed` and `recordUsage` (`growth-sms/seam.ts`). Until
   #12 lands the seam is unwired and fails closed: no campaign is approved, every number reads as
   suppressed, every send refuses. #12 fills it in `growthSmsSeam()` (`growth-sms/wiring.ts`), and
   calls back into `applyOwnerKeyword` and `alertOnInboundText`.
2. **The line lookup extends #11's adapter.** `lookupLineType` joins `TelephonyProvider` (Twilio
   Lookup v2, line type intelligence). There is no second Twilio client. A landline, fixed VoIP,
   or a failed lookup gets no reply.
3. **Alerts are claimed before they are decided.** `owner_alert_log` holds one row per tenant,
   trigger and ref, inserted `pending` first, so the dial and machine-detection callbacks for one
   call cannot both send. The cap (20 a day) and the 24 hour repeat-caller rule count sent and
   pending request alerts; the day is the business's local day. The opt-in confirmation is a row
   of its own trigger and does not count.
4. **Consent.** The owner's opt in is a `consent_grants` row of the new class `sms_owner_alerts`
   (exact words as evidence) and an `action_log` row naming it; the settings row carries the
   number, the words' SHA-256, the time and the IP. STOP revokes and logs; START writes a new
   grant with the new method `sms_keyword`, allowed only for this class. The caller's keypress is
   not a `consent_grants` row (that table is the owner's consent to us); it is
   `missed_call_keypresses`, with the prompt's version, and only "1" consents.
   The reply itself goes out in the business's name, so it is an act on the owner's behalf
   (INV-1): the owner turns it on in /account with its own unticked box, writing a grant of the
   class `sms_instant_reply` whose evidence quotes the reply word for word. Without a live grant
   no caller hears the prompt and no reply sends; every sent reply names the grant. Added after
   the compliance officer's review of this PR (finding 1).
7. **Consent evidence restricts deletion.** The settings, keypress and reply tables are
   `on delete restrict` from tenants, as `consent_grants` is, so a tenant purge cannot take
   consent records with it.
5. **Growth gets a number through #11's code.** `trackingNumberAllows` admits Growth when both
   flags are on: the number, its forward and its site swap. The call log, report and recording
   stay Command only (`callTrackingAllows`).
6. **Metering.** A sent reply is `billable` and calls `recordUsage`; owner alerts never do.
   `GROWTH_ALLOWANCE` holds the approved plan numbers for #12's meter.

## Consequences
- Nothing sends until #12's real sender reports the relevant campaign approved, even with the flag
  on. The flag only lets the code consider sending.
- The postgres store for 0050 is not written; postgres mode refuses every call, as 0049's does.
- The quote form trigger exists behind `LEAD_CAPTURE_LIVE`. A text to the form's customer (with
  the separate unticked box) is not built: the form is not built.
- The opt-in words, alert, prompt and reply are drafts pending the compliance officer
  (`GROWTH_SMS_COPY_STATUS`). The outside-waits guide's B5 text was not available in the repo.
