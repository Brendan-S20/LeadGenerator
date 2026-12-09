# ADR-0042: Review request emails go through the outbound tree, claimed before each send

- Status: **Proposed** 2026-10-30, pending Brendan on the PR (labels approval: legal, approval: migration,
  approval: visual). Migration 0042 is NOT APPLIED. `REVIEW_REQUESTS_ENABLED` is false.
- Date: 2026-10-30
- Related: issue #65, #64, #73, INV-1, INV-4, INV-8, INV-21, INV-25, ADR-0005, ADR-0017.

## Context
Growth promises "Review request emails to your past customers" on Growth and Command. The owner adds
past customers in /account; each gets one email asking for a Google review and at most one reminder.
The recipients are not our customers and not prospects: they are the business's customers, whose
addresses the owner gives us. The issue asks us to decide the from address.

## Decision
1. **The list is `review_request_customers` (0042), one row per address per tenant.** Name, normalized
   address, source (`owner_single` or `owner_csv`), the account that added it, when, and the owner
   statement they checked, stored word for word. The same table records the one request and the one
   reminder: a claim time and an outcome for each, each written once. The guard trigger refuses any
   other change, any second write, a reminder sooner than 7 days after a sent request, and an owner
   delete after a claim. RLS on with `owns_tenant`, service role only, as 0041.
2. **Mail goes through `src/lib/providers/outbound/`, never the transactional sender.** These messages
   go to people with no account and no relationship with the product, from many tenants, so they are
   bulk commercial mail. INV-8 forbids that on the Workspace transactional account. The outbound tree
   already holds every INV-25 duty in code: the composer builds the advertisement line, the postal
   address and the one-click unsubscribe, and `send()` asks the suppression list on every call. Two
   templates join its closed union, `review_request` and `review_reminder`, with a per-template
   advertisement line: "This email is an advertisement from {business}, sent for them by
   CustomerReady, a product of The North." A new recipient source, `owner_customer`, records where the
   address came from, and `send()` refuses it with any other template and the review templates with
   any other source.
3a. **The business is the CAN-SPAM sender** (15 U.S.C. 7702(16)), so the footer carries its postal
   address from the confirmed facts beside The North's. No address in the facts, no send.
3. **The from address is its own registered domain.** `REVIEW_REQUEST_FROM_ADDRESS` on exactly
   `REVIEW_REQUEST_SENDING_DOMAIN`, a domain registered only for this, on a provider whose terms allow
   mail to customer lists a client supplies, with SPF, DKIM and DMARC. The runner refuses it when
   `NORTHLIGHT_SMTP_FROM` is unset or shares its registered domain, or when any of
   `OUTBOUND_PROSPECT_DOMAINS` does, so a complaint spike on one cannot sink another. The from name is "<Business> via CustomerReady", so the
   customer sees who asked and the composer's rule that the from name names us still holds. Reply-To is
   the owner's account address, so a customer's reply reaches the business.
4. **Every send is claimed first.** An hourly cron reads what is due, composes each message, then
   claims it with a conditional write. Only the run whose write matched sends. A claimed step is never
   sent again: a failed send is recorded `failed` and not retried. At most once beats a duplicate.
5. **The review link is Google's own form for the Place ID on record**
   (`https://search.google.com/local/writereview?placeid=...`), until #64 connects a Business Profile.
   The composer accepts only that link and the Business Profile short link, so no request can point a
   customer at a private form first (INV-4). No Place ID, no send.
6. **Unsubscribe is global.** The suppression list is keyed by address alone, so one unsubscribe stops
   mail to that address from every tenant. The owner sees "Not sent. This address asked us not to email
   it", which is true whichever email the opt-out came from.
6a. **Consent is the owner's statement on each row, and it is withdrawable.** A review request is not a
   Google action, so INV-1's Business Profile policy is not engaged and no `action_log` row is written.
   The statement is never filed under, and never satisfies, the `reviews` class. The owner can take a
   customer off before the request goes, and cancel the reminder until it goes
   (`reminder_canceled_at`).
7. **Off until it is ready.** `REVIEW_REQUESTS_ENABLED` is a code flag, false. With it off, /account
   shows nothing, the actions refuse, and the cron answers `disabled`. Foundation is refused in the
   view, in every action and in the runner. No live outbound transport exists today, so in postgres
   mode the runner reports `not_configured` and sends nothing even with the flag on.

## Consequences
- Turning it on needs: 0042 applied; a live outbound transport behind `createOutboundEmailProvider`,
  whose acceptable use policy is recorded in docs/03 as allowing this mail; hard bounce and complaint
  webhooks that append to suppression; the review domain registered and authenticated;
  `REVIEW_REQUEST_FROM_ADDRESS`, `REVIEW_REQUEST_SENDING_DOMAIN`, `NORTHLIGHT_SMTP_FROM`,
  `OUTBOUND_POSTAL_ADDRESS`, `OUTBOUND_UNSUBSCRIBE_SECRET` and `NORTHLIGHT_CONTROL_ORIGIN` set;
  growth's approval of the copy (a live transport refuses placeholder copy) with the words pinned by
  compliance; a Place ID and a postal address on record for each tenant that uses it; and Brendan's
  journal line recording the flip.
- Opens are not tracked. A tracking pixel is a separate decision with its own compliance review.
- A customer added more than 30 days before the cron can send (no Place ID, plan lapsed) is not sent
  late; the row stays and the owner can see it never went.

## Amendment 2026-12-06 (issue #475): the live transport exists, unconfigured

`providers/outbound/smtp.ts` is a vendor-neutral SMTP transport behind
`createOutboundEmailProvider`. It replaces the sentences above that say no live outbound transport
exists. In postgres mode the runner uses it only when `REVIEW_REQUEST_EMAIL_PROVIDER=smtp` and the
four `REVIEW_REQUEST_SMTP_*` values are set. Resend (docs/03 INV-8 RS5), Google hosts and anything
shared with the transactional sender are refused. One attempt per send. A live sender meeting
unapproved copy stops the run before any claim (`not_configured`, `copy`).

Everything else under Consequences is still owed before the flag can flip, including a chosen
provider whose acceptable use policy docs/03 records, and the bounce and complaint webhooks.
`REVIEW_REQUESTS_ENABLED` stays false.

