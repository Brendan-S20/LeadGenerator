import {
  checkoutFakeAllowed,
  planChangeTierSale,
  sessionOpenedByFake,
  stripeBillingProvider,
  tierSellable,
  TIERS,
  type SubscriptionPlanChange,
  type SubscriptionShopAddon,
  type Tier,
} from "@/lib/providers/billing";
import { currentFakeBilling } from "./bootstrap";
import type { SubscriptionRecord } from "./store";

/**
 * Plan switching for the account page (issue #62, ADR-0037). The provider
 * that started the subscription changes it, as with cancel (L10-gg6): a fake
 * session through the fake, and only where the fake is allowed; any other
 * through the Stripe adapter and its gate. Null: no provider may change it.
 */
export function planChangeControlsFor(sessionId: string): (SubscriptionPlanChange & SubscriptionShopAddon) | null {
  if (sessionOpenedByFake(sessionId)) return checkoutFakeAllowed(process.env) ? currentFakeBilling().subscriptions : null;
  return stripeBillingProvider().subscriptions;
}

/**
 * The plans an owner may move to from the record alone: an active plan with
 * its session and tier, every other tier this session's mode sells
 * (`planChangeTierSale`). Live mode offers only an available tier, so while
 * Growth and Command are not available a live Foundation plan has nowhere to
 * move and the section does not render. The provider re-checks everything a
 * record cannot know (a pause, a scheduled cancel, an open invoice).
 */
/**
 * The old plan targets the account page passes (`planTargets`): only for an active plan, and none at all with the
 * embedded gate open (ADR-0067), where plan changes happen on /account/billing. A backup to the view's own check.
 */
export function accountPlanTargets(subscription: Pick<SubscriptionRecord, "state" | "tier" | "activeSessionId">, displayActive: boolean, embeddedOpen: boolean): readonly Tier[] {
  if (embeddedOpen || !displayActive) return [];
  return planChangeTargets(subscription);
}

export function planChangeTargets(subscription: Pick<SubscriptionRecord, "state" | "tier" | "activeSessionId">): readonly Tier[] {
  if (subscription.state !== "active" || !subscription.activeSessionId || !subscription.tier) return [];
  const sale = planChangeTierSale(subscription.activeSessionId);
  return TIERS.filter((tier) => tier.id !== subscription.tier && tierSellable(tier.id, sale));
}
