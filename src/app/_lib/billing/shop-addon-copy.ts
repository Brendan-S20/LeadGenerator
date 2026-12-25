/**
 * The store add-on's lines on the account page and its confirm page (issue
 * #181). UNAPPROVED wording: every line here waits for approval.
 */

import { SHOP_ADDON_PLAN } from "@/lib/providers/billing";

const usd = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

export const SHOP_ADDON_SEE_PRICE_BUTTON = "See what you pay today";
export const SHOP_ADDON_REMOVE_BUTTON = "Remove Shop";
export const SHOP_ADDON_ADD_BUTTON = "Add Shop";
export const SHOP_ADDON_BACK = "Go back without changing anything";
export const SHOP_ADDON_OFF_LINE = "Shop is turned off right now. You can remove it from your plan here.";

export function shopAddonAddLine(cents: number): string {
  return `Today we charge ${usd(cents)} to your card on file for Shop for the rest of this billing month. After that, Shop is $${SHOP_ADDON_PLAN.priceUsd} a month, billed with your plan.`;
}

export function shopAddonRemoveLine(cents: number): string {
  return `${usd(cents)} for the unused part of this month becomes a credit on your account. It is used on your next bills until it runs out.`;
}

/** Keyed by `?addon=` on /account. */
export const SHOP_ADDON_LINES = {
  added: "Shop is now on your plan.",
  removed: "Shop is no longer on your plan.",
  stale: "That page was out of date, so this change was not made. Check the details below and try again.",
  declined: "The charge for Shop didn't go through, so nothing changed. Check the card on file with your bank, then try again.",
  failed: "We couldn't make that change. Nothing changed and nothing was charged.",
  unsure: "We can't confirm that change yet. It may have gone through, and your card may have been charged. Check your plan and receipts on this page before you try again.",
} as const;

export type ShopAddonCode = keyof typeof SHOP_ADDON_LINES;

/**
 * The line /account draws for `?addon=`. The two success codes are in the
 * address bar, so each draws only while the page's own read agrees with it.
 */
export function shopAddonCode(code: string | undefined, carried: boolean | null | undefined): ShopAddonCode | undefined {
  if (code === undefined || !Object.hasOwn(SHOP_ADDON_LINES, code)) return undefined;
  if (code === "added" && carried !== true) return undefined;
  if (code === "removed" && carried !== false) return undefined;
  return code as ShopAddonCode;
}
