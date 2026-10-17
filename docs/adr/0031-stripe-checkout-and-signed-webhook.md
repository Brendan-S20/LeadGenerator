# ADR-0031: Stripe Checkout and the signed webhook, test mode first

- Status: accepted. Built in `src/lib/providers/billing/stripe.ts`, `stripe-webhook.ts`,
  `webhook-signature.ts`, `select.ts`, `src/app/api/billing/stripe/route.ts`,
  `src/app/control/account/actions.ts` and `src/app/control/checkout/` (2026-10-17, uncommitted at
  writing). Unexercised against Stripe until Brendan's first 4242 run (docs/12-go-live.md, 5a).
- Date: 2026-10-17
- Related: ADR-0005, ADR-0017, ADR-0025 and its addendum; INV-28 (sprint gg L10-gg4 and gg6, the
  sprint hh webhook condition, ROSCA (2)); issue #25.

## Context
CustomerReady could not take money: `createCheckoutSession` and `onEvent` threw `not_configured`,
and the only webhook route was an unsigned dev stand-in that answers 404 outside files mode.
Everything around them existed: the state machine, the handler, the summary page, the portal, the
lifecycle gate. Each choice below is one a later agent could reverse by accident and silently let a
forged request move a plan, double-apply an event, or charge in the wrong mode.

## Decision
1. **Hosted Checkout, subscription mode, over `fetch`** (no SDK, ADR-0005). One line item, the
   tier's `STRIPE_PRICE_*` price, quantity 1. `client_reference_id` and `metadata[slug]` carry the
   tenant slug; `metadata[tier]` and `subscription_data[metadata]` carry slug and tier. Success and
   cancel URLs are the account page, built by `accountReturnUrl(originFromHeaders(...))` and held
   to the portal's return URL rule (https on `CONTROL_DOMAIN`, localhost only under a test key).
   No trial, promotion code field, customer email or add-on is sent (ROSCA (2) (c)). Pinned
   `Stripe-Version`, one `Idempotency-Key` per call reused on retries. The hosted URL is never
   logged.
2. **The gate first, the tier second.** `gatedSecretKey` before anything: no key is
   `not_configured`, a live key is `live_disabled` unless `BILLING_LIVE_ENABLED` is exactly `true`.
   Only `isAvailableTierId` tiers: Growth and Command refuse `invalid_request` whatever env is set.
3. **Which provider.** `checkoutUsesStripe`: Stripe when `DATA_BACKEND=postgres` and
   `STRIPE_SECRET_KEY` is a Stripe key (test or live; a live key refuses rather than fall back);
   otherwise the fake. Files mode never reaches Stripe, so local runs and the suite cannot.
4. **Cancel goes to the provider that opened the session**, never to whatever is configured now:
   `cs_test_fake_` to the fake, any other id to the Stripe adapter's `subscriptions.cancel`
   (immediately, ADR-0025 decision 3). That is L10-gg6's "same adapter and gate". The record then
   moves through `handleBillingEvent` with Stripe's own end date; a refusal changes nothing.
5. **No disk cache for a Stripe session.** The summary page and Continue read the session back from
   Stripe (`checkoutSessionContext`), under the same own-tenant rule as the file cache (M3). A
   server's disk on Vercel is per instance and read only. The fake keeps its file cache.
6. **A Stripe test session continues to Stripe's hosted test page.** Continue to Payment accepts a
   live session, or a test session that is not the fake's. The button's words still follow the
   session's own flag, so a test session reads "Start My Site, Test Mode" under the TEST MODE banner.
7. **Signature verification by hand over `node:crypto`.** HMAC-SHA256 with the whole `whsec_`
   secret over `${t}.${rawBody}`, the body's exact bytes; any one `v1` matching (secret rolls);
   `v0` and other schemes ignored; constant-time compare of every candidate; 300 seconds either
   way; one numeric `t`. Missing secret, missing or malformed header, stale, or mismatch: 400 with
   an empty body, before any read or write.
8. **The route is `/api/billing/stripe`**, outside the middleware, reading the body once as bytes.
   Answers: 400 (verification, envelope, or a live event while live billing is off), 200 (applied,
   already applied, an unhandled type, a session not ours, or a state machine refusal such as a
   cancel for a canceled plan), 500 (a Stripe read or a store write failed: Stripe retries).
9. **Mapping.** `checkout.session.completed` maps from the signed object alone (paid, subscription
   mode, our slug, our tier). `customer.subscription.deleted` and `invoice.payment_failed` read the
   session behind the subscription (`GET /v1/checkout/sessions?subscription=`) for the session id
   and slug, never a metadata value alone. `invoice.paid` hands only the envelope to
   `invoicePaidEvent`, which re-reads the invoice (the sprint hh condition). `occurredAt` comes from
   the event (`created`, or the subscription's `ended_at`), never the clock.
10. **Idempotent on the Stripe event id.** A webhook event's ledger key is `stripe_event:<evt id>`
    (a paid invoice keeps `invoice.paid:<in id>` and records the event id beside it). A content key
    would merge two distinct events of one type, session and second; the route tests caught exactly
    that. A replay, including Stripe's re-signed retry, changes nothing.

## What must not change, and the test that pins each
- 1, 2: `stripe-checkout.test.ts` (exact form body, no trial or promo, gate before any request,
  Growth and Command refused, same idempotency key on retry, no key or URL in logs).
- 3: `select.test.ts` "checkoutUsesStripe"; `account/stripe-actions.test.ts` "files mode keeps the fake".
- 4: `account/stripe-actions.test.ts` "cancelAction: the provider that opened the session stops it".
- 5, 6: `checkout/stripe-continue.test.ts`.
- 7: `webhook-signature.test.ts` (replay outside tolerance, wrong secret, extra v0, several v1).
- 8 to 10: `stripe-webhook.test.ts` and `api/billing/stripe/route.test.ts` (bad signature refused;
  a signed `checkout.session.completed` moves claimed to active in test mode; claimed, active,
  past_due, active, past_due, canceled; replays).

## Consequences
- **Cost:** no infrastructure. Checkout is 1 Stripe call; the summary page 1 read per view; a cancel
  or failed-invoice webhook 1 read; a paid invoice 2. $0 per tenant beyond Stripe's own fees.
- **Minutes:** none per tenant. A 500 retries on Stripe's side for up to three days.
- **Still owed before `BILLING_LIVE_ENABLED`:** the 4242 run and its ROSCA (2) screenshots, a
  receipt email for a Stripe purchase (the fake's approve sends one; the Stripe path sends none yet),
  the test-clock proof of past due and recovery, and the rest of L10. The old dev route
  `/api/billing/webhook` can be deleted once the signed path has run.
- **Reversible:** all of it. The flag `STRIPE_CHECKOUT_BUILT` is on; it changes nothing a visitor
  sees until the gate reads `live`.
