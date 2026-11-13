/**
 * Monthly add-ons to a plan. One export, as `TIERS` is for the ladder, so the
 * billing config, the account copy and the Terms read one number.
 *
 * The store (issue #177, parent #173). Brendan, Nov 10 2026, relayed by Helm,
 * in his words: "Yes, store is an add-on on any plan, no sales cut" (2:28 PM
 * ET) and "$79 a month for the store add-on" (2:30 PM ET). Month to month,
 * on Foundation, Growth or Command alike, and CustomerReady takes no
 * application fee and no share of the business's sales: `salesCutPercent`
 * is zero and nothing reads it as anything else.
 *
 * Not yet billed. Charging for the add-on (a Stripe Price, the Checkout line
 * and the plan copy) is #181; this is the one place the price lives until
 * then, and `SHOP_ADDON_BILLED` says it is not on any invoice yet.
 */

export interface Addon {
  readonly id: "shop";
  readonly name: string;
  readonly priceUsd: number;
  readonly cadence: "month_to_month";
  /** Available with every tier, never only some. */
  readonly onAnyTier: true;
  /** CustomerReady's share of the business's sales. Always zero. */
  readonly salesCutPercent: 0;
}

export const SHOP_ADDON: Addon = Object.freeze({
  id: "shop",
  name: "Store",
  priceUsd: 79,
  cadence: "month_to_month",
  onAnyTier: true,
  salesCutPercent: 0,
});

/** Flips in #181, with the Stripe Price and the plan copy. Until then nothing charges for the store. */
export const SHOP_ADDON_BILLED = false as boolean;

/** "$79 a month", for copy. */
export const shopAddonPriceLine = (): string => `$${SHOP_ADDON.priceUsd} a month`;
