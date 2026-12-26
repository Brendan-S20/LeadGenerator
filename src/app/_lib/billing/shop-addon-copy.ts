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

const AFTER_THAT = `After that, Shop is $${SHOP_ADDON_PLAN.priceUsd} a month before any tax or discount, billed with your plan.`;

/** By what the preview says happens today. */
export function shopAddonAddLine(cents: number, due: "card" | "credit" | "next_bill" = "card"): string {
  if (due === "credit") return `You pay nothing today. Your account credit covers Shop for the rest of this billing month. ${AFTER_THAT}`;
  if (due === "next_bill") return `You pay nothing today. ${usd(cents)} for the rest of this billing month goes on your next bill. ${AFTER_THAT}`;
  return `Today we charge ${usd(cents)} to your card on file for Shop for the rest of this billing month. ${AFTER_THAT}`;
}

/** The confirm page with no preview to show. It says nothing about charges: a change may be in progress. */
export const SHOP_ADDON_NO_PREVIEW_LINE = "We can't show the details of this change right now.";

export function shopAddonRemoveLine(cents: number, due?: "card" | "credit" | "next_bill"): string {
  if (due === "next_bill") return `${usd(cents)} for the unused part of this month comes off your next bill.`;
  return `${usd(cents)} for the unused part of this month becomes a credit on your account. It is used on your next bills while you keep your plan.`;
}

/** Keyed by `?addon=` on /account. */
export const SHOP_ADDON_LINES = {
  added: "Shop is now on your plan.",
  removed: "Shop is no longer on your plan.",
  /** Removed, and the credit write did not confirm. Stripe's events try it again (`payCreditFromEvent`). */
  credit_pending: "Shop is no longer on your plan. We couldn't confirm the credit for the unused part of this month yet. We'll try again automatically. If your next bill doesn't show it, contact us.",
  stale: "That page was out of date. Check the details below before you try again.",
  declined: "The charge for Shop didn't go through, so nothing changed. Check the card on file with your bank, then try again.",
  failed: "We couldn't make that change. Nothing changed and nothing was charged.",
  /** Only for an add that charges the card today. */
  unsure: "We can't confirm that change yet. It may have gone through, and your card may have been charged. Wait a few minutes, then check your plan on this page before you try again.",
  /** Every removal, and an add covered by credit or going on the next bill. */
  unsure_change: "We can't confirm that change yet. It may have gone through. Wait a few minutes, then check your plan on this page before you try again.",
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
  if (code === "credit_pending" && carried === true) return undefined;
  return code as ShopAddonCode;
}
