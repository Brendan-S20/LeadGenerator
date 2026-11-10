# ADR-0050: Missed-call text-back and two-way texting, built dark on the #11 number

- Status: **Proposed** 2026-11-10, pending Brendan on the PR (labels approval: migration,
  approval: billing, approval: legal). Migration 0050 is NOT APPLIED. `SMS_TEXT_BACK_LIVE` is false.
- Date: 2026-11-10
- Related: issue #12, issue #11 and ADR-0049 (the tracking number), issue #74 (Privacy and Terms SMS
  terms, not done), issue #62 (Stripe prices), issue #68 (Growth, not built here), issue #71
  (locations), ADR-0005, ADR-0017, INV-7 (amended 2026-11-10), INV-8, INV-25.
- Numbering: 0050 is the next number after the open #11 PR's 0049.

## Context
Command promises missed-call text-back and two-way texting from the business's own number. INV-7
forbade any SMS code before a written per-client 10DLC plan. Brendan decided that plan on Oct 24,
2026 (issue #12): texting runs through our Twilio account as the ISV HoundStackISV, with The North
Consulting LLC as the primary profile and brand, and one subaccount per client business holding the
client's Secondary Customer Profile, secondary brand in its own legal name, one campaign, one
Messaging Service and the #11 tracking number (Twilio ISV architecture #1). Registration starts at
publish. Fees pass through as plain line items that never say "Twilio". The Console check that day
found no primary brand yet.

## Decision
1. **Registration is data, not calls.** `sms_accounts.registration_status` holds what Twilio
   reported (`not_started` to `approved`, `rejected`, `closed`), with a rejection's reason and
   whose fault it was. Nothing in this change submits a brand or a campaign. The one send path
   refuses unless the tenant's status is `approved`.
2. **The subaccount model is an adapter interface with a mock.** `SmsAccountProvider`
   (`createSubaccount`, `releaseNumber`, `deactivateCampaign`, `closeSubaccount`) lives in
   `src/lib/providers/telephony/`. Its Twilio implementation refuses every call; only the fake
   implements it. `ensureSmsAccount` (idempotent, at publish) and `teardownSmsAccount` (release,
   deactivate, close, keeping consent and messages) are tested against the fake and called from
   nowhere.
3. **One Twilio client.** Texts go through `twilioMessaging`, built on the same REST core,
   credentials and error type as #11's `twilioTelephony`. No SDK.
4. **One send path.** `sendText` checks the flag and plan, registration, the number's subaccount,
   suppression, consent, the 24 hour text-back limit and quiet hours, in that order, before the
   provider is called. Keyword answers are TwiML replies to the person's own text, not sends.
5. **Missed-call consent is a keypress, in the published terms' own words.** When a forwarded
   call ends missed, the #11 dial callback asks the caller to press 1 for a text, if every send
   rule could pass. The spoken offer is `missedCallConsentText`: the client /privacy and /terms
   phrase ("press 1 to get one text from {business} at the number you called from") and the
   terms' disclosure built from `SMS_LINES` (#74), so the consent, the first text and the
   published terms cannot drift. The keypress is stored as an `opt_in` with source
   `call_keypress` and those exact words as its evidence, and one text goes out at once. A
   keypress never undoes a STOP; only the person's own START does.
5a. **One owner of the missed-call text (decided on PR #158).** `src/app/_lib/sms/missed-call.ts`
   is the only module that offers, records consent for and sends the after-missed-call text. #68
   (PR #157) calls it, passing its own plan gate (`allows`) and program flag (`live`), and drops
   its own copy.
6. **Text consent is append only and per tenant.** `sms_consent_events` holds `opt_in` and
   `opt_out` events; the latest for a tenant and phone decides. `outbound_suppressions` (0006) is
   keyed by email address and is not widened: phone opt-outs are per sender (the carriers' rule),
   so they sit beside the tenant. No method or grant deletes or updates one.
7. **Quiet hours use the recipient's zone, from the area code.** `recipient-zone.ts` maps each
   US area code to the zone or zones it covers. A code that spans two zones is quiet when either
   is; an unknown code (a new overlay, Canada, the Caribbean) is held to the business's zone and
   the four contiguous US zones together, so the fallback only narrows the window. A text within
   24 hours of the person's own text or keypress is a reply and is not held to quiet hours.
8. **Usage is metered after the fact and never gates.** Texts count Twilio's billed parts;
   call minutes are each forwarded call's length rounded up. The 80% owner notice fires once per
   resource per billing period. The spike alert compares today (business-local) with the
   tenant's own average over the previous 14 days, needs 3 times that and at least 30 texts or 60
   minutes, and uses the plan's daily share (allowance / 30) for a tenant with under 3 days of
   history. All of it lives in `SPIKE_ALERT`. Both run only after a text is sent and recorded or a
   call has ended, and a failure in them is swallowed.
9. **Overage and fees are records only.** `usage_ledger` holds plain line items at the approved
   rates and registration fees at cost; a resubmit is billable only when /ops marked the
   rejection as the customer's details. Nothing calls Stripe (#62, approval: billing).
10. **Notices are recorded, not sent.** The transactional email union is closed (INV-8). The
    three new notices (each inbound text, 80%, spike to support@customerready.app) are recorded
    by `recordingNotifier` and the 80% and spike alerts show in /account and /ops. Adding the email
    templates is a separate, compliance-reviewed change.

11. **A call is never dropped for a plan change (fixes a #11 bug).** A call to a live tracking
    number whose tenant is downgraded or canceled, or whose plan cannot be read, used to answer
    `<Reject/>`. It now gets `passthroughForwardTwiml`: a plain `<Dial>` to the owner's real phone,
    with no recording, notice, machine detection, callback, log row or text offer. Only a number
    no tenant holds is rejected.

## Consequences
- Turning texting on needs: the primary profile and brand, a client approved by the carriers,
  0050 applied with its postgres store, a subaccount token lookup for webhook signatures (Twilio
  signs a subaccount's webhooks with that subaccount's token), the email templates, #74, the
  compliance ruling on the wording, and a live test call.
- Teardown steps are in `sms_account_events`, not `action_log`, because an action_log row needs
  a consent grant and the owner's registration consent is collected with the registration
  details, which this change does not build.
- Growth's text-back (#68) can reuse `sendText` and the consent events unchanged.
