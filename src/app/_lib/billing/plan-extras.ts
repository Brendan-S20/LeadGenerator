/**
 * Issue #181 (Plans 8 of 8): what the plans and pricing surfaces add for the
 * store and for social posting, each behind its own flag. Both stay off; no
 * env file in the repo sets either. With both off every surface renders
 * exactly what it rendered before #181, and `plan-extras.test.ts` holds the
 * pricing band and the account ladder to that.
 *
 *   shop    The $79 a month store add-on (`SHOP_ADDON_PLAN`): a note under
 *           the cards, a row in the compare table, a pricing question, and an
 *           unticked box on each Choose form. Shown only where checkout can
 *           sell it (`shopAddonOffered`), never on SHOP_ENABLED alone: with
 *           the flag on and the add-on not `available`, a live deployment
 *           sells only available items, so the page names no $79 offer it
 *           cannot honor (CR Product GATE on PR #205, blocker 1).
 *   social  SOCIAL_POSTING_LIVE (`@/app/_lib/social/flag`). The posting line on
 *           the plans `SOCIAL_POSTING_BY_TIER` names, its compare rows and a
 *           pricing question.
 */

import { checkoutTierSale, checkoutUsesStripe, shopAddonSellable } from "@/lib/providers/billing";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { socialPostingLive } from "@/app/_lib/social/flag";

type Env = Readonly<Record<string, string | undefined>>;

export interface PlanExtras {
  readonly shop: boolean;
  readonly social: boolean;
}

export const PLAN_EXTRAS_OFF: PlanExtras = Object.freeze({ shop: false, social: false });

/**
 * Today's extras. Read at render, so a flip shows on the next request with no
 * copy edit. `shop` is the same rule as the Choose box, so the copy and the
 * box always agree: a surface offers the add-on only where it can be bought.
 */
export function planExtrasOf(env: Env = process.env): PlanExtras {
  return { shop: shopAddonOffered(env), social: socialPostingLive(env) };
}

/**
 * Whether a Choose form offers the store add-on box: SHOP_ENABLED on, Stripe
 * checkout in use (the local fake has no add-on line), and a mode that sells
 * the add-on (`shopAddonSellable`: while it is not `available`, test mode with
 * BILLING_TEST_TIERS_OPEN only).
 */
export function shopAddonOffered(env: Env = process.env): boolean {
  return shopEnabled(env) && checkoutUsesStripe(env) && shopAddonSellable(true, checkoutTierSale(env));
}

/** The Choose form's add-on box. Unticked by default (INV-28 ROSCA (2) (c): no pre-selected add-on). */
export const SHOP_ADDON_FIELD = "shop_addon";
export const SHOP_ADDON_FIELD_VALUE = "yes";

/** True only when the owner ticked the box and the add-on is offered here and now. */
export function shopAddonChosen(formData: FormData, env: Env = process.env): boolean {
  return formData.get(SHOP_ADDON_FIELD) === SHOP_ADDON_FIELD_VALUE && shopAddonOffered(env);
}
