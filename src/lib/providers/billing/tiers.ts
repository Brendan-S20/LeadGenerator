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
    available: false,
    cadence: "month_to_month",
    setupFeeUsd: 0,
    highlighted: true,
  }),
  Object.freeze({
    id: "command",
    name: "Command",
    priceUsd: 549,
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
 * in live mode: Growth and Command stay off the live price list until the
 * commit that ships the last feature on their card flips `available`.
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
