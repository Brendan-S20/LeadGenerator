/**
 * Plan switching: moving a running subscription between Foundation, Growth
 * and Command (issue #62, ADR-0037). Our own action, not Stripe's customer
 * portal: the portal stays card update only (`./portal`), so the one place a
 * plan changes is a confirm page that states the price and the proration
 * before anything runs.
 *
 * THE RULE, in the words the confirm page uses (`planChangeRuleLine` in
 * `src/app/_lib/billing/plan-change-copy.ts`): a change takes effect now. The
 * rest of this billing month is prorated by the second. Moving up, the
 * difference is charged to the card on file today. Moving down, the unused
 * part of this month at the higher price becomes an account credit used on
 * the next bills until it runs out; nothing is refunded. Your billing date stays the same. Stripe terms: one
 * subscription item, its price swapped, `proration_behavior=always_invoice`,
 * the preview's `proration_date` sent again on the change so the amount
 * charged is the amount shown.
 *
 * A change runs only on a subscription that is active, not paused, not set to
 * cancel, with no open or draft invoice and no pending invoice item: anything
 * else is refused `plan_not_changeable` before any write, so a change never
 * stacks on a charge the owner has not seen. An upgrade whose charge fails is
 * not applied (`payment_behavior=pending_if_incomplete`): Stripe keeps the old
 * price and the call is refused `payment_failed`.
 *
 * The record's tier moves on the webhook (`customer.subscription.updated`,
 * mapped to `subscription.updated`), never on this call's answer, so the page
 * cap and the change allowance follow the plan Stripe holds.
 */

import { BillingError } from "./errors";
import type { TierId } from "./tiers";

export interface PlanChangeArgs {
  /** The tenant's `activeSessionId`: the Checkout Session that started the subscription. */
  readonly sessionId: string;
  /** The tier to move to. Refused `same_tier` when it is the subscription's own. */
  readonly tier: TierId;
}

export interface PlanChangePreview {
  readonly sessionId: string;
  readonly fromTier: TierId;
  readonly toTier: TierId;
  readonly direction: "upgrade" | "downgrade";
  /** Charged to the card on file when the change runs, integer minor units. 0 for a downgrade. */
  readonly chargeNowCents: number;
  /** Account credit used on later bills, integer minor units. 0 for an upgrade. */
  readonly creditCents: number;
  /** Lowercase ISO 4217. */
  readonly currency: string;
  /** The moment the proration is computed at. The change sends it back, so the amount charged is the amount shown. */
  readonly prorationDate: Date;
  readonly test: boolean;
}

export interface PlanChangeResult {
  readonly sessionId: string;
  readonly tier: TierId;
  readonly test: boolean;
}

export interface SubscriptionPlanChange {
  previewPlanChange(args: PlanChangeArgs): Promise<PlanChangePreview>;
  /** `prorationDate` is the preview's, unchanged. */
  changePlan(args: PlanChangeArgs & { readonly prorationDate: Date }): Promise<PlanChangeResult>;
}

/** What adding or removing the store add-on moves today, from the provider's own preview. */
export interface ShopAddonPreview {
  readonly on: boolean;
  /** Adding: the amount for the rest of the month, after any account credit. Removing: the credit made. Integer minor units. */
  readonly amountCents: number;
  /** Adding only: charged to the card today, covered by account credit, or too small to charge and put on the next bill. */
  readonly due?: "card" | "credit" | "next_bill";
  /** Lowercase ISO 4217. */
  readonly currency: string;
  /** The change sends this back, so the proration is the one shown. */
  readonly prorationDate: Date;
  readonly test: boolean;
}

/** Issue #181, ADR-0060: the store add-on on a running plan. A second item on the same subscription. */
export interface SubscriptionShopAddon {
  /** Whether the running plan carries the add-on. Null: this deployment cannot tell, so nothing is offered. */
  shopAddonState(args: { readonly sessionId: string }): Promise<boolean | null>;
  /** The same, whatever SHOP_ENABLED says: an owner who has the add-on can still remove it. Null: no configured Price. */
  shopAddonCarried(args: { readonly sessionId: string }): Promise<boolean | null>;
  /** Null when the subscription is already as asked, so there is nothing to confirm. */
  previewShopAddon(args: { readonly sessionId: string; readonly on: boolean }): Promise<ShopAddonPreview | null>;
  /**
   * Returns only when a read made after the change shows the state asked for.
   * A throw marked `leftNothingChanged` changed and charged nothing;
   * `addon_out_of_date` means this request did not make the change; any other
   * throw means it may have. `prorationDate` is the preview's, unchanged.
   * A removal also needs `shownCreditCents`, the preview's amount, and is never
   * invoiced: it goes on the customer's balance. `addon_credit_pending` means
   * the add-on is gone and that credit is not there yet.
   */
  setShopAddon(args: { readonly sessionId: string; readonly on: boolean; readonly prorationDate: Date; readonly shownCreditCents?: number }): Promise<{ readonly on: boolean }>;
}

/** How far back a preview's proration date may be when the change runs. Older, the owner sees a fresh preview. */
export const PLAN_CHANGE_PREVIEW_TTL_MS = 30 * 60 * 1000;

/** A proration date the change may send: a valid Date, not in the future, at most `PLAN_CHANGE_PREVIEW_TTL_MS` old. */
export function assertProrationDate(value: unknown, now: Date): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new BillingError("invalid_request", "A plan change needs the preview's proration date.");
  }
  const age = now.getTime() - value.getTime();
  if (age < -60_000 || age > PLAN_CHANGE_PREVIEW_TTL_MS) {
    throw new BillingError("invalid_request", "That plan change preview is out of date. Nothing was changed.", { code: "preview_expired" });
  }
  return value;
}

/** A net proration (positive: owed now; negative: credit) split into the two numbers the confirm page shows. */
export function splitProration(netCents: number): { chargeNowCents: number; creditCents: number } {
  return netCents >= 0 ? { chargeNowCents: netCents, creditCents: 0 } : { chargeNowCents: 0, creditCents: -netCents };
}
