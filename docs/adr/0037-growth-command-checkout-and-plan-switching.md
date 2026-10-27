# ADR-0037: Growth and Command checkout, the test-mode sale gate, and plan switching

- Status: **Proposed** 2026-10-27 (issue #62, draft PR). Needs Brendan's approval (labels: billing,
  legal, visual) and Helm's billing review before merge.
- Date: 2026-10-27
- Related: ADR-0031 (Stripe checkout), ADR-0025 (no pay or finalize), INV-28 (priced surfaces,
  portal conditions), issue #62, issue #73 (build order, step 1), issue #52 (cancel at period end),
  issue #55 (Terms acceptance), issue #58 (live Stripe actions).

## Context
Brendan decided on 2026-10-24 that Growth ($299) and Command ($549) launch fully built and for
sale. Neither could be bought, and no plan could change once bought. The issue also says neither
may be bought on production until each tier's feature list is closed, and that `available` flips
only in the commit that ships the tier's last feature. Production on Vercel runs a Stripe test key
today, so "test mode may sell it" alone would put Growth and Command buttons on the live site.

## Decision
1. **`available` stays false for Growth and Command.** It still means sold live. A test,
   `tier-availability.test.ts`, fails if a tier is available while any of its lineup items is
   `notBuilt` or `planned`. Foundation's one older unbuilt item is listed by its text as a known
   exception.
2. **A sale gate separate from `available`: `TierSale`.** `tierSellable(tier, sale)` is the one
   check. `available_only` is the default everywhere and the only answer for a live key or live
   event. `every_tier` applies only to a test key with `BILLING_TEST_TIERS_OPEN=true`
   (`tierSaleOf`), or to the in-memory fake (local development and tests only, `checkoutFakeAllowed`).
   The account page, `chooseTierAction`, the Stripe checkout create, the checkout webhook, the plan
   change and its webhook all apply it, so the page is never the only check. Set the flag on
   Preview only.
3. **Plan switching is our own action, not the Stripe portal.** The portal stays card update only
   (INV-28 portal conditions are unchanged; `subscription_update` on is still a misconfiguration).
   `/account` lists the plans an active plan may move to. `/account/plan?tier=` shows the provider's
   own preview: Stripe's `POST /v1/invoices/create_preview` with the swapped item,
   `proration_behavior=always_invoice` and a `proration_date`. The proration lines are summed into
   today's charge or the credit. The page states the new price and the rule before the one button.
   The button sends the same `proration_date` back, so the amount charged is the amount shown.
4. **The proration rule.** The change takes effect now and the billing date stays the same. The
   rest of the billing month is prorated by the second. Moving up, the difference is charged today
   (`always_invoice`). Moving down, the unused part becomes an account credit (Stripe's customer
   balance from the negative proration invoice), used on the next bills until it runs out. It can
   be larger than one bill, so the page never says "your next bill". Nothing is refunded. A
   preview older than 30 minutes is refused `preview_expired`, and the page shows a fresh one with
   a line saying why. `always_invoice` is
   used both ways so that no pending invoice item is left behind. A pending item would make our
   cancel at period end refuse `pending_charges` (L6).
5. **Only a clean plan changes.** Refused `plan_not_changeable` before any write: not active,
   paused, cancel scheduled, a change already pending, an open or draft invoice, a pending item, or
   more than one item. An upgrade whose charge fails is not applied
   (`payment_behavior=pending_if_incomplete`) and is refused `payment_failed`. The change POST
   carries an Idempotency-Key derived from the subscription, item, price and proration date, so a
   double click makes one change.
6. **The tier moves on the webhook, in event order.** An update older than the last one applied
   (a `tier_applied_at:` marker in the grow-only processed-event ledger, so no migration) is
   recorded and moves nothing. `customer.subscription.updated` maps to our
   `subscription.updated`, with the tier taken from the subscription's one item price. A change
   still waiting on payment (`pending_update`) is ignored. The handler sets `record.tier` for the
   running plan's own session and moves no state. Every other update, such as a renewal, a pause
   or a scheduled cancel, maps to the same tier and changes nothing. The page cap
   (`pageCapsForTier`) and the change allowance (`CHANGE_REQUEST_ALLOWANCE`) read `record.tier`, so
   both follow within that one event. The canceled and failed-payment mappings now read the price
   first and fall back to the metadata tier, because the checkout's metadata keeps the tier the
   plan started on.
7. **A downgrade deletes and unpublishes nothing.** The owner's site stays as it is. Only a cancel
   unpublishes. Pages already over the new tier's cap stay up: the served gate checks a site
   against the tier stored with that site when it was generated, not the subscription's. The new
   cap applies the next time the site is generated. Command-only resources
   (tracking numbers #11, texting #12) do not exist yet. When they ship, each issue states its own
   release schedule on a downgrade. This ADR then gains that line.

## Consequences
- Brendan's steps: run `scripts/stripe-test-setup.ts` with the sandbox test key. It creates the
  three prices only in `acct_1UKhfyHgpa5ZYxD4`, and refuses any other account before writing. Set
  the three `STRIPE_PRICE_*` ids and `BILLING_TEST_TIERS_OPEN=true` on Preview. Add
  `customer.subscription.updated` to the test webhook endpoint's events. Live prices stay his step
  in #58.
- The live sale of Growth and Command needs one commit per tier that ships its last feature and
  flips `available`. Nothing else changes, because live mode reads `available`.
- Stripe request shapes come from docs.stripe.com/billing/subscriptions/prorations (read
  2026-10-27). They are pinned by `stripe-plan-change.test.ts` against a scripted `fetch` and are
  unexercised against Stripe until the sandbox run in docs/12, step 10a.
- Terms section 8 says no part of a paid month is refunded. A downgrade's account credit is
  not a refund. Brendan APPROVE Helm widget t554s2869 (kept exact §8 via t562s2903); Terms §8 + plan-change UI cover account credit on later bills.
