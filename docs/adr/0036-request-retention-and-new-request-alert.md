# ADR-0036: Request retention, the new request alert, and retiring the waitlist

- Status: **Accepted** 2026-10-17 (Brendan, issue #39, "Approve All" at 9:00 PM ET, including the
  migration and the Privacy wording). Migration 0034 is APPLIED to elbcbgvlkhavoebnepes
  (2026-10-18, version 20261018042408, name 0034_intake_retention).
- Date: 2026-10-17
- Related: ADR-0032 (trade start form), ADR-0028 decision 5 (the quote request purge this copies),
  INV-8 amendment 2026-09-27c (ops alert, O1 to O6), docs/legal/privacy.md, issue #39.

## Context
/start is built and off (`START_FORM_LIVE = false`). Before it turns on, three things had to exist:
someone has to hear about each request, old requests have to be deleted, and the home page
waitlist has to stop taking requests once /start does.

## Decision
1. **One alert per stored /start request.** `src/app/_lib/ops/intake-alert.ts` sends the
   `intake_received` kind of the one `ops_alert` template to `OPS_ALERT_TO`, after the row is
   stored. It names the business, its trade, city and state, and links to `/ops/intake` on
   `CONTROL_DOMAIN`. It never carries the phone number, email, owner name or license number; the
   provider's validator refuses those keys and any `@`, line break or `://` in a text field
   (docs/03, INV-8 amendment 2026-10-17). This is the one
   ops alert kind that carries words a customer typed, by Brendan's approval. A failed send logs
   its class and the request stands.
2. **180 days, unless the sender became a customer.** Both `interest_submissions` and
   `trade_intake_requests`. "Became a customer" means the request's email (trimmed, lowercased) is
   the owner email of a subscription in `active`, `past_due` or `canceled`: paid at least once.
   `claimed` does not count, since it was never paid. A customer's request then falls under the
   account rows of Privacy. This rule lives in one place per adapter
   (`CUSTOMER_SUBSCRIPTION_STATES` in the db types).
3. **A daily cron, fail closed.** `/api/cron/intake-purge` at 04:45 UTC. Files mode deletes
   nothing. Before deleting, it probes DELETE on both tables with a delete that matches no row;
   if either is refused (42501), it deletes nothing, sends the `intake_purge_unfinished` alert and
   answers 500. Counts only in the body; the alert carries only why and when.
4. **Migration 0034 grants DELETE to service_role** on both tables. RLS stays on, no policy, no
   anon or authenticated privilege. Supabase's default privileges may already have given
   service_role DELETE (0007 and 0028 revoked from public, anon and authenticated only); 0034 makes
   it explicit and checks it.
5. **The waitlist retires with the flag.** With `START_FORM_LIVE` on, the landing's band 18 links
   to /start using lines already approved, and `POST /api/interest` answers 410 before reading
   anything. Rows already stored stay until the purge covers them.

## Consequences
- Deploying this before 0034 is applied means a daily ops alert from the purge, and nothing deleted.
- A customer who signs up under a different email than the one on the request has that request
  deleted at 180 days. Their account and site are unaffected.
- Turning on `START_FORM_LIVE` still waits on Brendan confirming that support@customerready.app
  receives mail.

## Follow-up 2026-11-10: the flag is on
- Brendan confirmed in writing that support@customerready.app receives mail, his exact words
  (Nov 10 2026, 7:47 AM ET): "Yes, turn on /start; support@customerready.app gets mail". That
  meets the last condition in Consequences above.
- `START_FORM_LIVE` was turned on in the commit that adds this note, 2026-11-10. With it on, band 18
  links to /start in the lines already approved (issue #53), and `POST /api/interest` answers 410
  before it reads anything (`src/app/api/interest/retired.test.ts`).
- Unchanged: `GBP_ENABLED` and `DIRECTORY_LIVE` stay false. No price, billing or legal text changed.

## Follow-up 2026-11-24: Other business requests get their own alert
- An Other business request sends `other_request_received` instead of `intake_received`, one alert per
  stored request, in the words Brendan approved. It links to `/ops/requests`, where Accept and Decline
  are. Other trades keep decision 1 unchanged (docs/03, INV-8 amendment 2026-11-24).
