# ADR-0051: Shop payouts through Stripe Connect, Standard-equivalent accounts and direct charges

- Status: **Proposed** 2026-11-10, pending Brendan on the PR (labels approval: billing, approval:
  migration, approval: legal). Migration 0055 is NOT APPLIED. `SHOP_ENABLED` is unset (false).
- Date: 2026-11-10
- Related: issue #174 (Shop 1 of 8), parent #173, ADR-0005 (provider adapters), ADR-0031 (Stripe
  Checkout and the signed webhook), migration 0046 (the service-role-only pattern), INV-5.
- Numbering: 0051 is the next unused ADR number on origin/main at 880ec8c. 0052 is claimed by open
  PR #157 and is not reused.

## Context
A business on CustomerReady cannot take payment for its own goods. Our Stripe code bills only our
own subscriptions: one platform account, hosted Checkout in subscription mode, one signed webhook
(ADR-0031). The shop needs each business paid into its own Stripe account, with the business as the
seller.

Brendan's decisions, Nov 10 2026, relayed by Helm, in his words:

1. 2:28 PM "Standard Stripe accounts for CR stores".
2. 2:28 PM "Yes, store is an add-on on any plan, no sales cut".
3. 2:30 PM "$79 a month for the store add-on" (pricing copy is #177 and #181, not this ADR).
6. 2:33 PM "Yes, stay on Vercel as one app".
8. 2:38 PM "Yes, hold [the first shop prospect] until a test order works".

## Decision
1. **Connected accounts with Standard-equivalent controller settings.** Stripe's current Accounts
   API describes an account by `controller` properties instead of `type=standard`. Every create
   sends exactly these, and nothing else chooses them:

   | Setting | Value | Meaning |
   |---|---|---|
   | `controller[stripe_dashboard][type]` | `full` | the business owns the full Stripe Dashboard |
   | `controller[fees][payer]` | `account` | the business pays Stripe's processing fees |
   | `controller[losses][payments]` | `stripe` | Stripe, not CustomerReady, owns negative balances |
   | `controller[requirement_collection]` | `stripe` | Stripe collects and verifies identity |

   This is the configuration Stripe documents as equivalent to a Standard account. Express and
   Custom (or any `express` or `none` dashboard, or platform-paid fees, or platform-owned losses)
   are out of scope. The values were written from Stripe's reference as known when this was
   drafted and have not been exercised against Stripe from this session; the first test-mode run
   (Brendan) confirms them, and the adapter test pins them so a change is deliberate.
2. **Direct charges through hosted Checkout, the business is merchant of record.** In a later
   phase a goods checkout is a Checkout Session created on the connected account (the
   `Stripe-Account` header), so the charge, the fee, the refund and the dispute all live on the
   business's account. Not built here.
3. **No application fee.** No code path sets `application_fee_amount` or any fee percent; a test
   reads the adapter source to keep it that way. The store add-on is billed through our own
   subscription (#177), never as a cut of a sale.
4. **Onboarding through Account Links.** The owner presses Connect Stripe on `/account`. We create
   (or reuse) the tenant's account with an idempotency key of `cr-connect:<slug>:<replaced account or
   "first">`, then a `type=account_onboarding` Account Link. Its `return_url` and `refresh_url` are
   `https://<CONTROL_DOMAIN>/account?shop=returned#shop` and `?shop=expired#shop`, held to the same
   rule as the portal return URL (`assertReturnUrl`: https on the control domain, or localhost for a
   test key). On return we read the account once (`GET /v1/account` with `Stripe-Account`) so the
   status is current before the webhook lands. OAuth is not used: Stripe steers new platforms to
   Account Links, and they need no client id or redirect allowlist.
5. **No SDK.** Plain `fetch` in `src/lib/providers/billing/stripe-connect.ts` (ADR-0005, ADR-0031),
   pinned to the same `Stripe-Version`. Calls on behalf of a connected account send
   `Stripe-Account: acct_...`; platform calls send none.
6. **Test mode only.** The adapter refuses a live key whatever `BILLING_LIVE_ENABLED` says
   (`CONNECT_LIVE_ALLOWED = false` in code), refuses a live-mode answer, and the webhook refuses a
   live-mode event. Going live is a code change on its own PR.
7. **The connected account id is service role only.** Migration 0055 adds
   `stripe_connect_accounts` (one row per tenant, the account id unique across tenants, capability
   flags only: charges, payouts, details submitted, Stripe's disabled reason) and
   `stripe_connect_events` (the dedupe ledger). RLS on with no policy, every grant to public, anon
   and authenticated revoked, the 0046 pattern. The owner sees a status word, derived on the
   server; neither the account id nor any Stripe field reaches the page.
8. **Five states.** `not_connected` (no row), `onboarding_incomplete` (charges off),
   `charges_enabled`, `payouts_enabled` (charges and payouts), `disconnected` (the business
   deauthorized us). Shown on `/account` and `/ops/shop`.
9. **A separate Connect webhook.** `POST /api/shop/stripe-connect`, verified by
   `webhook-signature.ts` under `STRIPE_CONNECT_WEBHOOK_SECRET`. If that secret is unset or equals
   `STRIPE_WEBHOOK_SECRET`, every delivery is refused, so a platform-signed body can never pass as a
   Connect event, and the platform route refuses Connect-signed bodies by the same check. This phase
   acts on `account.updated` and `account.application.deauthorized`; other types answer 200 and
   change nothing. Dedupe is by Stripe event id, recorded after the change it carries is applied (a
   crash between leaves the id unrecorded, and the retry applies the same snapshot again, which
   changes nothing). A status from an event older than the stored one is skipped, and a disconnect
   is final for that account id.
10. **`SHOP_ENABLED`, off.** Exactly `true` turns the section, the action and the ops page on. No
    env file sets it. While off, `/account` renders no section and no button, the action redirects
    home without a read, `/ops/shop` says off, and the overview does not link it. A signed
    deauthorization is still applied while off: a business leaving never waits on a flag (INV-5's
    rule for disconnects).
11. **One app.** Everything lives in this repository and the one Vercel project, on
    `CONTROL_DOMAIN` (decision 6).

## Proposed Terms wording (pending legal, not in `docs/legal/terms.md`)
For the Terms section on stores, for counsel to review. Nothing here is approved or in force:

> **Online stores.** If you turn on the store add-on, your customers buy from you, not from
> CustomerReady. You are the seller and the merchant of record for every order. Payments go to the
> Stripe account you connect, under Stripe's own agreement with you. Stripe charges you its
> processing fees. You are responsible for your products, prices, taxes, shipping, refunds,
> returns, chargebacks and disputes, and for your own policies to your customers. CustomerReady
> builds and hosts the store pages and does not take a share of your sales. We do not hold your
> customers' card details. You can disconnect your Stripe account at any time from your Stripe
> dashboard.

## Consequences
- A business can connect a Stripe test account and see its status, once 0055 is applied and the
  flag is on. Nothing charges anyone yet.
- With no store wired (postgres mode before 0055 is applied) `/account` shows its unavailable line,
  `/ops/shop` says so, and the webhook answers 500 to a deauthorization so Stripe retries it until
  a store exists.
- A disconnected business that reconnects gets a new account and a new row value; the old id is
  not kept. A late event for the old id is answered 200 and changes nothing.
- Chargebacks and negative balances are Stripe's and the business's, never CustomerReady's, which
  is the point of decision 1.

## What must not change, and the test that pins each
- The controller settings and no fee: `src/lib/providers/billing/stripe-connect.test.ts`.
- Forged, unsigned, wrong-secret and replayed webhooks: `src/app/api/shop/stripe-connect/route.test.ts`.
- No owner read of an account id: `src/app/_lib/shop/connect.test.ts`,
  `src/lib/providers/db/stripe-connect-migration.test.ts`, and on a scratch cluster
  `src/lib/providers/db/stripe-connect.pg.test.ts`.
- Flag off, no Connect button anywhere: `src/app/control/account/shop-flag-off.test.ts`.

## Not done here
The live proof that a test-mode business connects a Stripe test account and `/account` shows
charges enabled (covered with mocks only); applying 0055; the Postgres store wiring (written,
`postgresConnectStore`, waiting on 0055); registering the Connect endpoint in the Stripe Dashboard;
products, cart and goods checkout (later phases).
