# ADR-0060: The store add-on is a second line on the plan's subscription

Status: accepted for the dark build, pending Brendan's billing, legal and visual sign-off (issue #181)

## Context

Brendan settled the store's pricing on #173 and #181, Nov 10 2026 (relayed by Helm, in his words):
"Yes, store is an add-on on any plan, no sales cut" and "$79 a month for the store add-on". The
checkout sent one line item (ADR-0031), the webhook activated a plan only for "one line, the
tier's price", and nothing in the plans said anything about a store or social posting.

## Decision

1. `SHOP_ADDON_PLAN` in `src/lib/providers/billing/tiers.ts`, beside `TIERS`, holds the add-on:
   $79, month to month, on any tier, `salesCutPercent: 0`, `available: false`. Every surface reads
   `shopAddonPriceLine()`, so the wording is "$79 a month" everywhere.
2. The add-on is a second recurring line (`line_items[1]`) on the same subscription Checkout
   Session, not a second subscription. One bill, one cancel, one portal.
3. The Price id comes from `STRIPE_PRICE_SHOP_ADDON`, as each tier's does. Before any session is
   created, the adapter reads that Price and refuses unless it is active, monthly, USD, in the key's
   mode and exactly `SHOP_ADDON_UNIT_AMOUNT_CENTS`. A misconfigured env can never charge another
   amount. No code path creates a Price.
4. The add-on is sold only with SHOP_ENABLED on, and while `available` is false only where every
   tier is sold (Stripe test mode with BILLING_TEST_TIERS_OPEN). The owner ticks an unticked box
   on the Choose form (INV-28 ROSCA (2) (c): no pre-selected add-on). Every line of add-on copy
   (the note, the compare row, the pricing question) follows the same rule as the box
   (`shopAddonOffered`), never SHOP_ENABLED alone, so no surface names a $79 offer the deployment
   cannot sell (CR Product GATE on PR #205, blocker 1).
5. The webhook accepts a completed checkout with the tier's price plus the add-on's only while
   SHOP_ENABLED is on and the session's metadata names the add-on. With the flag off it is "one
   line, the tier's price", as before.
6. Social posting placement lives in `SOCIAL_POSTING_BY_TIER` (Growth and Command, as recommended
   on #181), shown only while SOCIAL_POSTING_LIVE is on.

## Consequences

- With both flags off the checkout request, the idempotency key and every pricing surface are
  byte-identical to main (tests and a render diff on the PR).
- Done in the follow-up: `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`
  and `.deleted` read the plan's price and set aside the add-on's (`onePlanPrice`, only when
  `STRIPE_PRICE_SHOP_ADDON` is set). Not done, needed before the flag flips: the subscription
  record does not store that the store was bought; the
  checkout summary page's add-on line, which INV-28 ROSCA (2) (b) says compliance reviews first.
- Running plans (SHOP_ENABLED on only): the owner adds or removes the add-on on /account, and a
  plan switch keeps it. Stripe is read for whether it is on; the record still does not store it.
  An add is charged pro rata at once (`error_if_incomplete`); a removal leaves a prorated credit,
  as a plan downgrade does. Still not done: the embedded billing page (ADR-0067) has no add-on
  control, and the checkout summary line above.
- PR #193 carries the same $79 in `addons.ts`; whichever merges second makes one re-export the
  other.
