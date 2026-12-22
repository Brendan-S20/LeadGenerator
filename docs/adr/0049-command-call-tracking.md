# ADR-0049: Command call tracking: one Twilio number per source, swapped into the site as it is served

- Status: **Proposed** 2026-11-10, pending Brendan on the PR (labels approval: migration,
  approval: legal, approval: visual). Migration 0049 is applied on north-leads (read-only check, 2026-12-22). `CALL_TRACKING_LIVE` is false.
- Date: 2026-11-10
- Related: issue #11, issue #12 (subaccounts, fee pass-through, teardown), issue #62 (plan gating),
  issue #64 (GBP connect), ADR-0004, ADR-0005, ADR-0017, ADR-0033, INV-1, INV-2, INV-9.
- Numbering: 0049 is the next number free on main, and no PR was open on 2026-11-10.

## Context
Command ($549/mo) promises call tracking. Launch is call only (#53, #54), so the number on a
Command site is the main way a lead reaches the owner. The owner wants each call logged with
time, length, caller, result and where the caller found the number (the site or the Google
Business Profile). Twilio is the carrier. Twilio credentials do not exist yet in any environment.

## Decision
1. **One number per source.** A tenant holds at most one live number per source, `site` or
   `gbp` (partial unique index on `released_at is null`). The source of a call is the source of
   the number dialed. This needs no attribution guesswork, no cookies and no call-time lookup.
   Only the `site` number is bought in this change. The `gbp` number waits for GBP API access and
   the owner's `profile_info` consent (#64); until then nothing touches Google and `GBP_ENABLED`
   stays false.
2. **The site swap happens at serve time.** `serveWithTrackingNumber` replaces the confirmed
   business_facts phone with the tenant's tracking number in every place the renderer drew it
   (header, call buttons, contact block, footer, tap-to-call bar, LocalBusiness `telephone`),
   keeping the site's own digit format. It runs on the preview, the owner's publish view and the
   published site, like the offer banner. The stored page never changes, so the QA gate's verdict
   on it stands (the swap is digits only; `site.test.ts` runs the rendered gate on swapped pages)
   and a flag change, downgrade or cancel shows the owner's number again on the next view. The
   number comes from `tracking_numbers`, never from model output. `sms:` links keep the owner's
   number because the tracking number takes voice only. The Business Profile and citations keep
   the owner's number (NAP consistency, scope update of Oct 24). Any failed read serves the page
   unchanged, so a lead still reaches the owner.
3. **Status without recording.** The forward is `<Dial>` with `<Number machineDetection>`. The
   dial's outcome and Twilio's AnsweredBy for the owner's leg decide the status: not connected is
   `missed`; connected to a machine is `voicemail` (the owner's own voicemail took it); otherwise
   `answered`. Each callback merges into the row and the status is worked out again, so the order
   the callbacks arrive in does not matter. A call is logged on arrival, so it is on the
   dashboard on the next page load.
4. **Recording is opt-in, noticed and recorded as consent.** Off for every new number. Turning it
   on is an owner action with an unticked box; it writes a `consent_grants` row of the new
   `call_recording` class (method `portal_toggle`, evidence the exact statement shown) and an
   `action_log` row naming it, in one store call. While on, the caller hears the notice before the
   dial and the dial records from answer. Turning it off revokes the grant and logs that against
   it. A CHECK holds that a number records only while it names a grant. The wording is
   `draft_pending_compliance`.
5. **Adapter and subaccounts.** Every Twilio call goes through `src/lib/providers/telephony`
   (REST over fetch, no SDK). Each call takes an optional `account`, the subaccount SID #12 will
   create under HoundStackISV; the main credentials act on a subaccount, so no per-client secret is
   stored. Webhook signatures are checked with the token of the delivery's AccountSid; only the
   main account resolves today, so subaccount deliveries are refused until #12 adds the lookup.
   Release on cancel is #12's teardown; nothing here deletes a number.
6. **Callers are never dropped.** A live number whose tenant's plan no longer includes call
   tracking (a downgrade, a cancel, or a plan that cannot be read) forwards straight to the
   business's real number: its confirmed business_facts phone now, else the number it was bought
   to forward to. No log row, no recording, no notice, no callbacks (`passThroughForward`, which
   #157 and #158 reuse). `past_due` still includes tracking, since its site keeps serving (0035).
   Only a number no tenant holds is rejected. The number is released only by #12's teardown.
7. **Dark until Brendan says otherwise.** `CALL_TRACKING_LIVE` (false) gates the provider (refuses
   before reading a credential), the webhooks (404 before reading anything), the /account section,
   every owner action except turning recording off, and the site swap. Postgres mode refuses every
   store call until 0049 is applied and its adapter lands, the GBP store's precedent.

## Consequences
- Turning on needs: Twilio credentials and `CALL_TRACKING_WEBHOOK_ORIGIN` in Vercel Production,
  0049 applied and the postgres adapter written against it, the compliance officer's ruling on the
  recording wording and on whether a self-made recording toggle needs an INV-2 owner notice (the
  `call_recording` action_log rows appear in the unnotified ops read until stamped), the /account
  screenshots, and one live test call. `machineDetection` on `<Number>` and the AMD callback's
  `ParentCallSid` are read from Twilio's documentation and must be confirmed on that live call.
- Number fees are #12's to pass on. Growth's single number (#68) and Command per location (#71)
  reuse the table: a location adds a column then, not a new table.
- The monthly call count for the call report (`src/app/_lib/billing/copy.ts`) can read `call_log`
  directly; it is not built here.

## Alternatives considered
- **One number with source detection** (a swap script or referrer lookup): needs client script,
  which tenant sites do not run (security review M1), and guesses where an exact answer is free.
- **Re-render the stored site with the tracking number**: ties a billing or flag change to a
  regenerate and a fresh QA run, and leaves the owner's number off a site whose number is
  released.
- **Our own voicemail recording** to detect voicemail: records callers whether or not the owner
  chose recording. Machine detection reads the owner's leg instead.
