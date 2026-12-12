/**
 * The pricing ladder. One export, everywhere: billing, receipts and funnel
 * copy all read `TIERS` rather than each keeping its own copy of the three
 * prices, so a price change is one edit instead of a grep-and-hope.
 *
 * Source: docs/00-business-case.md and the standing pricing decision in
 * `.claude/hive/STATE.md` (sprint 2026-09-21-e, "full ladder, Growth
 * highlighted, per business case 4.3, reversible on Brendan's word"). Prices
 * as Brendan set them on 2026-10-17, matching Terms section 1. Month
 * to month, no setup fee, on every tier: there is no annual commitment and
 * no onboarding charge to wire into Checkout.
 */

import {
  DEFAULT_TIER_ID,
  TIER_PAGE_CAPS,
  pageCapsForTier,
  tierIdOrDefault,
  type TierId,
  type TierPageCaps,
} from "@/lib/billing/tier-caps";

export { DEFAULT_TIER_ID, TIER_PAGE_CAPS, pageCapsForTier, tierIdOrDefault, type TierId, type TierPageCaps };

export interface Tier {
  readonly id: TierId;
  readonly name: string;
  readonly priceUsd: number;
  /** Whether a new customer can choose this tier today. */
  readonly available: boolean;
  readonly cadence: "month_to_month";
  readonly setupFeeUsd: 0;
  /** Shown as the recommended tier on the ladder. Exactly one is true. */
  readonly highlighted: boolean;
}

export const TIERS: readonly Tier[] = Object.freeze([
  Object.freeze({
    id: "foundation",
    name: "Foundation",
    priceUsd: 149,
    available: true,
    cadence: "month_to_month",
    setupFeeUsd: 0,
    highlighted: false,
  }),
  Object.freeze({
    id: "growth",
    name: "Growth",
    priceUsd: 299,
    // Issue #625 (Brendan, Dec 12 2026): off sale until its features are finished, Sentry-passed and verified live.
    available: false,
    cadence: "month_to_month",
    setupFeeUsd: 0,
    highlighted: true,
  }),
  Object.freeze({
    id: "command",
    name: "Command",
    priceUsd: 549,
    // Issue #625: as Growth.
    available: false,
    cadence: "month_to_month",
    setupFeeUsd: 0,
    highlighted: false,
  }),
]);

const BY_ID: ReadonlyMap<TierId, Tier> = new Map(TIERS.map((t) => [t.id, t]));

/** Runtime guard for a tier id read from an untyped boundary: a form post, a query string, a stored record. */
export function isTierId(value: string): value is TierId {
  return BY_ID.has(value as TierId);
}

/** Runtime guard for a tier id that can start checkout today. */
export function isAvailableTierId(value: string): value is TierId {
  return isTierId(value) && tierById(value).available;
}

/**
 * Which tiers a deployment may sell, or switch a plan to (issue #62,
 * ADR-0037). `available_only` is the default everywhere and the only answer
 * in live mode: a tier is on the live price list only while `available`,
 * which flips in the commit that leaves its card with no unbuilt item.
 * `every_tier` is test mode with BILLING_TEST_TIERS_OPEN=true, or the fake in
 * local development and tests, so checkout, the webhook and plan switching
 * can be proven end to end while no real money moves. `tierSaleOf`
 * (`./lifecycle`) reads it from the environment.
 */
export type TierSale = "available_only" | "every_tier";

export function tierSellable(value: string, sale: TierSale): value is TierId {
  return isTierId(value) && (sale === "every_tier" || tierById(value).available);
}

/** The ladder's order, low to high: an upgrade moves to a higher rank. */
export function tierRank(id: TierId): number {
  return TIERS.findIndex((tier) => tier.id === id);
}

/** Throws rather than returning `undefined`: a `TierId` that has no row here is a defect in this file, not a caller mistake. */
export function tierById(id: TierId): Tier {
  const tier = BY_ID.get(id);
  /* istanbul ignore next: TierId is closed to the three ids above; this only fires if the union and the table drift. */
  if (!tier) throw new Error(`No tier definition for ${id}`);
  return tier;
}

// ------------------------------------------------------------ the store add-on

/**
 * The Shop add-on (issue #181, Plans 8 of 8; parent #173). Brendan, Nov 10
 * 2026, relayed by Helm, in his words: "Yes, store is an add-on on any plan,
 * no sales cut" (2:28 PM ET) and "$79 a month for the store add-on" (2:30 PM
 * ET). A second recurring line on the plan's own subscription, month to
 * month, on Foundation, Growth or Command alike. CustomerReady takes no
 * application fee and no share of the business's sales; the business pays
 * Stripe's processing and any Stripe Tax on its own Standard account.
 *
 * Here, beside `TIERS`, so the checkout, the pricing copy and the Terms draft
 * read one number. `available` is false until the store phases (#174 to
 * #177) ship and Brendan's billing, legal and visual gates pass; with it
 * false the add-on is sold only where every tier is (Stripe test mode with
 * BILLING_TEST_TIERS_OPEN, or the fake), and only while SHOP_ENABLED is on.
 * PR #193 (#177) carries the same price in `./addons.ts`; whichever merges
 * second makes one re-export the other.
 */
export interface PlanAddon {
  readonly id: "shop";
  readonly name: string;
  readonly priceUsd: number;
  readonly cadence: "month_to_month";
  /** Sold with every tier, never only some. */
  readonly onAnyTier: true;
  /** CustomerReady's share of the business's sales. Always zero. */
  readonly salesCutPercent: 0;
  /** Whether a live checkout may sell it. Flips with Brendan's sign-off, not before. */
  readonly available: boolean;
}

export const SHOP_ADDON_PLAN: PlanAddon = Object.freeze({
  id: "shop",
  name: "Store add-on",
  priceUsd: 79,
  cadence: "month_to_month",
  onAnyTier: true,
  salesCutPercent: 0,
  available: false,
});

/** The add-on's price in Stripe's minor units: the amount a checkout's add-on Price must carry. */
export const SHOP_ADDON_UNIT_AMOUNT_CENTS = SHOP_ADDON_PLAN.priceUsd * 100;

/** "$79 a month": the one wording every surface and the Terms draft use. */
export function shopAddonPriceLine(addon: PlanAddon = SHOP_ADDON_PLAN): string {
  return `$${addon.priceUsd} a month`;
}

/**
 * Whether a checkout may add the store. `shopOn` is SHOP_ENABLED, read by the
 * caller. Off: never. On: an available add-on in any mode, an unavailable one
 * only where every tier is sold (test mode with BILLING_TEST_TIERS_OPEN).
 */
export function shopAddonSellable(shopOn: boolean, sale: TierSale, addon: PlanAddon = SHOP_ADDON_PLAN): boolean {
  return shopOn && (addon.available || sale === "every_tier");
}

/**
 * Social posting by plan (issue #181 scope item 2, as recommended there:
 * Google, Facebook and Instagram from Growth up). The placement waits on
 * Brendan's sign-off on this PR; the copy reads this table, so moving it is
 * one edit. Shown only while SOCIAL_POSTING_LIVE is on.
 */
export const SOCIAL_POSTING_BY_TIER: Readonly<Record<TierId, boolean>> = Object.freeze({
  foundation: false,
  growth: true,
  command: true,
});
