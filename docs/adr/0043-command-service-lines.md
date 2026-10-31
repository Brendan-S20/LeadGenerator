# ADR-0043: Command's refresh, landing pages and quarterly call, built in-house behind one flag

- Status: **Proposed** 2026-10-30, pending Brendan on the PR (labels approval: migration, approval: visual).
  Migration 0043 is APPLIED on north-leads (ledger 20261030205818). `COMMAND_SERVICE_ENABLED` is true
  (Brendan, 2026-10-30). The owner side still waits on `CONTACT_INBOX_LIVE`, which stays false.
- Date: 2026-10-30
- Related: issue #70, ADR-0017, ADR-0023, ADR-0034, ADR-0037, ADR-0039, ADR-0040, ADR-0041, INV-1, INV-8,
  INV-9, INV-15, INV-28. Runbook: docs/runbooks/command-service.md.

## Context
Command promised three lines with no code and no process: a seasonal refresh each quarter, landing
pages for ad campaigns, and a quarterly call with a named contact. Brendan decided on Oct 24, 2026:
booking is in-house, no third-party tool; the named contact is support@customerready.app, stored per
tenant so it can change. Product locked the acceptance on Oct 30: landing pages noindex by default,
confirmations from and replying to support@customerready.app.

## Decision
1. **Data (0043).** Five tables, RLS on all: `command_contacts` (an override per tenant, our own
   domain only), `call_slots` (The North's calendar, no client policy), `call_bookings` (one live per
   time and per tenant, cancel written once, rows kept), `quarterly_refreshes` (one open per tenant,
   closed once, emailed once) and `landing_pages` (one live per path, 15 per tenant). A reschedule
   is one SQL function, so a move that loses a race keeps the old booking. Proven on Postgres 16:
   one owner cannot read or write another tenant's bookings.
2. **The refresh is a queue and a record, not a new generator.** The season note is an operator's
   brief and never reaches the model or the page (INV-9). Changes go through fact edits, the photo
   link and the regenerate that exist. The regenerate makes the owner's review stale, so nothing
   publishes until the owner confirms (ADR-0034). The what-changed email can only follow a review
   confirmed after the refresh started, and on a live site a publish after it.
3. **A landing page is served, not stored** (as ADR-0037 and ADR-0040). Built per request from the
   served version's own page for that service and a title from `facts.services` and
   `facts.serviceArea`. Not in the plan's page list, so in no menu; no tenant sitemap exists. Counted
   as a page by `pageCapViolations` at the tenant's current tier, at make time across every landing
   page, and by the text gate at every serve. The whole site with the page added passes
   `gatePublishable` at make time and at every serve; a block is a 404. Always noindex
   (`LANDING_PAGES_INDEXABLE` false). /account lists each one to the owner (compliance item 5a).
4. **Booking is plain forms.** Server actions in /account and one named write route in /ops
   (`command/act`, an INV-28 clause 5 addition). No script or embed from any other host.
5. **Email is transactional.** Two templates, `quarterly_call` (with a text/calendar REQUEST or
   CANCEL, one UID per tenant and quarter so a move replaces the event) and `quarterly_refresh`.
   The validator pins from and reply-to to `CONTACT_INBOX`. Recipients: the owner's account address
   and the tenant's named contact.
6. **One switch, two conditions.** The owner side and every email need `COMMAND_SERVICE_ENABLED` and
   `CONTACT_INBOX_LIVE` (compliance item 2). /ops works with both off, so the process can be
   rehearsed; an operator can always cancel a booking. The billing copy's three lines wait on
   `command_service` and read Coming soon until the flag is on.

## Consequences
- Nothing reaches an owner until Brendan applies 0043, flips the flag, and the inbox is proven.
- A landing page costs a full site render and gate per request. Pages are `no-store` already; if
  traffic from ads makes this matter, cache by served ref.
- Booking needs a phone on the site, because the confirmation promises a call to it.
- The runbook puts these lines at about 35 operator minutes a month per tenant, past the 10-minute target.
- If landing pages are ever indexed, each must pass `canPublishCityPage` (INV-15) and compliance
  reviews it.
