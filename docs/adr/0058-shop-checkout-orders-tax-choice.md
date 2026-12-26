# ADR-0058: Shop checkout, orders, shipping, pickup and the per-shop Stripe Tax choice (Shop 4 of 8)

- Status: **Proposed** 2026-11-11, pending Brendan on the PR (labels approval: billing, approval:
  migration, approval: legal, approval: visual). Migration 0066 is NOT APPLIED. `SHOP_ENABLED` is
  unset (false). Stripe is test mode only.
- Date: 2026-11-11
- Related: issue #177 (Shop 4 of 8), parent #173, ADR-0051 (Connect, Standard-equivalent accounts,
  direct charges, no fee), ADR-0053 (catalog), ADR-0054 (storefront and cart), ADR-0031 (the
  platform webhook), INV-8 (the closed email union).
- Numbering: 0058 is the next unused ADR number on origin/main at 5c87066 (0056 is the last; open PR
  #189 claims 0057). Migration 0066 (first drafted as 0061, renumbered 2026-11-13 at CustomerReady Product's
  direction: 0062 and 0064 were applied in production while the PR was open, 0063 keeps its slot,
  open PR #189 holds 0065) is this PR's number. Renumber at merge if another lands first.

## Context
After #176 a buyer can fill a cart and nothing more. The business needs to be paid, needs an order
list, needs to say how goods reach the buyer, and needs a tax posture. Brendan's decisions, Nov 10
2026, relayed by Helm, in his words:

- 2:28 PM "Standard Stripe accounts for CR stores" and "Yes, store is an add-on on any plan, no
  sales cut" (ADR-0051).
- 2:30 PM "$79 a month for the store add-on".
- 2:37 PM "Let each shop choose Stripe Tax". Each shop has a Stripe Tax setting on its own account,
  paid for by the business. Setup asks the owner to pick on or off, neither preselected, and the
  shop cannot go live until one is picked. Off shows a plain note that the business is responsible
  for collecting and paying sales tax. The choice is recorded with who and when, and can change
  later in /account.

## Decision
1. **Hosted Checkout in payment mode on the connected account.** `POST /_checkout` on the tenant
   host (same origin only, like `/_cart`) creates a Checkout Session with the `Stripe-Account`
   header: a direct charge, the business is merchant of record, Stripe's fees are the business's,
   and the buyer's receipt comes from Stripe. Plain `fetch` through the Connect request helper
   (`stripe-goods-checkout.ts`), no SDK, no `application_fee_amount`, `fee_percent`,
   `transfer_data` or `on_behalf_of` anywhere (a test reads the source). Nothing is written at
   checkout: the order exists only once the signed webhook says the session was paid.
2. **Prices come from the catalog at that moment and nowhere else.** Each line is `price_data` in
   whole cents from `cartView`, which read the live catalog. The cookie holds ids and quantities
   and has no price field; a cookie with one fails the line shape and reads as empty. The metadata
   carries one JSON array per line (product, variant, quantity, personalization, name, label, unit
   cents) so the webhook rebuilds the order from the session alone; it refuses a session whose
   lines do not add up to Stripe's subtotal.
3. **The tax choice is explicit and gates checkout.** `shop_settings.tax_choice` is null until the
   owner picks, with no default in the schema, the store or the form (the radios are never
   checked); `tax_chosen_by` and `tax_chosen_at` are set with it. `checkoutReadiness` names every
   blocker (`not_connected`, `no_tax_choice`, `no_delivery`), and the cart page offers no checkout
   form until none remain. On sends `automatic_tax[enabled]=true` on the business's own account.
   Off sends nothing, charges no tax, and the settings page says the business collects and pays its
   own. The order records the choice in force when the session was made.
4. **Delivery: up to two flat rates and local pickup.** Shipping sends `shipping_options` as
   `fixed_amount` rates and collects a US address; pickup sends neither, and the pickup
   instructions the buyer was shown ride in the metadata and are kept with the order and shown on
   the thank-you page. The buyer picks ship or pickup on the cart page (a hidden field when only
   one is offered). At least one delivery option is needed before checkout opens.
5. **Orders from the Connect webhook.** The existing endpoint maps `checkout.session.completed`
   (payment mode, `payment_status` paid) to `order.paid` and `charge.refunded` to `order.refunded`.
   A paid order is applied whatever `SHOP_ENABLED` says, because money moved. Dedupe is by event id
   and by session id (`shop_orders.checkout_session_id` unique); a retry under a new id finds the
   order and changes nothing. Stock is lowered once per order, floored at zero, by
   `shop_apply_order_stock` in Postgres under a row lock (the memory store does the same). A refund
   is mirrored: the amount, and status `refunded` when Stripe says the charge is fully refunded.
   Refunds themselves are done in the owner's Stripe dashboard; nothing here calls the refund API.
6. **The owner's email, gated.** `shop_order_paid` joins INV-8's closed union behind
   `SHOP_ORDER_EMAIL_APPROVED = false`. Composed from the order's facts, buyer-typed text defanged
   as `lead_received` does, one link (the order's own page), Reply-To the buyer's address exactly
   when it is one plain address, never sent to the buyer. Until the compliance office admits the
   template and approves the words, every send refuses with `notice_unapproved`; the order is
   recorded and shown either way, and the order page says whether the email went.
7. **CSP.** `SHOP_CHECKOUT_CSP` adds `https://checkout.stripe.com` to `form-action` on the cart page
   only while checkout is open (browsers check `form-action` on the 303 that follows the post).
   `script-src 'none'` stays on every answer. The thank-you and canceled pages are never
   indexable and carry no form.
8. **/account.** `/account/shop/settings` (the tax choice, the rates, pickup, the readiness list)
   and `/account/shop/orders` with an order page and Mark fulfilled (shipped orders) or Mark picked
   up (pickup orders), from `paid` only. The tenant is the session's; no page takes a slug.
9. **The add-on price lives in one place.** `SHOP_ADDON` in `addons.ts`: $79 a month, on any tier,
   `salesCutPercent: 0`, `SHOP_ADDON_BILLED = false`. Charging it (a Stripe Price, the Checkout
   line, the plan copy and Terms) is #181.
10. **Test mode only, nothing live.** The adapter refuses a live key, a live-mode session and a
    session for another tenant; the webhook refuses a live-mode event; 0066 constrains
    `livemode = false` and `cs_test_` session ids.

## Consequences
- A test-mode order can run from storefront to cart to hosted Checkout on a connected test account,
  be recorded with its lines, lower stock once, and show on /account, once 0055, 0056 and 0066 are
  applied and the flag is on. Decision 8 on #173 (the first shop prospect held until a test order works)
  waits on that run, which is Brendan's.
- With no store wired (postgres mode before 0066) the cart says checkout is not open, `/_checkout`
  refuses, and the paid webhook answers 500 so Stripe retries until a store exists.
- Checkout asks for cards only, so no delayed payment is expected. A session that completes unpaid
  is ignored; `checkout.session.async_payment_succeeded` is handled and records the order if one
  is paid later.
- Link can still appear at checkout. It confirms immediately, so it is allowed.
- A product removed from the catalog leaves its order lines named, with both ids cleared together
  (one composite key for product and variant), so an order reads the same after the shop changes.
- Reversing decision 3 (a default tax choice) or decision 2 (a price from the cookie or the form)
  would put money on an unreviewed input: do not.

## What must not change, and the test that pins each
- No fee, no transfer, test mode only: `stripe-goods-checkout.test.ts`, `addons.test.ts`.
- Prices from the catalog, never the cookie: `orders.test.ts` ("the charged amount comes from the
  catalog"), `route.checkout.test.ts`.
- The tax choice has no default and gates checkout: `shop-orders.test.ts`, `orders.test.ts`
  (readiness), `orders-view.test.ts`, `route.checkout.test.ts`, and on a scratch cluster
  `scripts/shop-orders-scratch-proof.sh`.
- Stock once, dedupe by event and by session, refunds mirrored: `shop-orders.test.ts`,
  `orders.test.ts`, the scratch proof.
- The email gate and its words: `shop-order.test.ts`, `separation.test.ts`.
- `/_checkout` on tenant hosts only: `middleware.test.ts`.

## Not done here
Charging $79 for the add-on (#181); custom order requests (#178); an /ops view of orders; the live
test-mode run on a connected account; applying 0066; registering `checkout.session.completed`,
`checkout.session.async_payment_succeeded` and `charge.refunded` on the Connect endpoint in the Stripe Dashboard; the Terms store section
(ADR-0051's draft wording, pending legal).

## Addendum 2026-11-12: the compliance ruling and buyer-detail retention
The rule-6 review (docs/03, "Ruling 2026-11-12 (issue #177, PR #193)") passed with conditions. The
ones built here, before 0066 is applied:

11. **Buyer details are kept for a bounded time (S1).** `shop_orders.buyer_purge_after` is the
    earliest of paid plus 365 days, 180 days after the order closes (fulfilled, picked up or
    refunded), and 30 days after the business's plan ends. 0066's trigger sets it, moves it earlier
    when a close time lands, and refuses any later value. At that date `shop_scrub_order_buyer`
    nulls the buyer's name, email, address name and lines, city and postal code, and every line's
    personalization, and stamps `buyer_scrubbed_at`; nothing may unscrub a row. The state and
    country, amounts, status, times, product names, option labels, pickup instructions and Stripe
    ids stay: the owner's bookkeeping.
12. **The daily scrub (S2, S3).** `/api/cron/shop-buyer-scrub` behind `CRON_SECRET`, run whatever
    `SHOP_ENABLED` says: shorten for ended plans, scrub what is due, re-count. A failed run or a row
    more than 7 days past its date is a 500, which `withCronAlert` turns into the operator's
    counts-only production_error alert; no new alert kind.
13. **A buyer's deletion request (S4).** `npm run shop:buyer-delete -- --slug <tenant> --order
    <id>` runs the same scrub on named orders and prints counts only. The owner-side control on the
    order page is owed before `CONNECT_LIVE_ALLOWED`.
14. **Truthful lines and strict parsing (S9 to S11).** No line promises a Stripe receipt; the
    pickup line is "Local pickup."; the dev outbox withholds the buyer's fields and Reply-To; the
    webhook schemas strip every undeclared field.

Still open, by owner: S5, S6 and S7 (legal: the Privacy section and row, the tenant store notice,
the Terms store section), S8 (Brendan, in writing: an INV-1 `shop_checkout` class, with
`no_grant` then joining `checkoutReadiness`), and the gate flips themselves.
