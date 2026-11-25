import { checkoutTierSale, isTierId, tierSellable, type TierId } from "@/lib/providers/billing";
import { checkoutRefusal, loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { tenantHasPhone } from "@/app/_lib/accounts/phone-gate";
import { saleHoldOf } from "@/app/_lib/billing/sale-hold";
import { assertTransition, IllegalTransitionError } from "@/app/_lib/billing/state";
import { businessPlanHeldElsewhere, loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";

/**
 * Everything `chooseTierAction` checks before it touches the billing provider,
 * in the same order, in one place. The hosted action and the embedded
 * `startPayment` both call this, so the two cannot drift: a sale hold, the
 * facts step, the phone, the state machine and the one-plan-per-business rule
 * hold on both paths. The refusals are the account page's own `error` codes.
 * The sample-tenant refusal stays with each caller (it runs first and redirects).
 */
export type PreflightResult =
  | { readonly ok: true; readonly tier: TierId; readonly subscription: SubscriptionRecord }
  | { readonly ok: false; readonly error: string };

export async function checkoutPreflight(session: { readonly slug: string; readonly email: string }, tierInput: string): Promise<PreflightResult> {
  if (!isTierId(tierInput)) return { ok: false, error: "invalid_tier" };
  const tier = tierInput;
  // Issue #62: a tier this deployment sells (`checkoutTierSale`).
  if (!tierSellable(tier, checkoutTierSale(process.env))) return { ok: false, error: "cannot_choose_tier" };
  // PB1: no checkout for a held tenant.
  if ((await saleHoldOf(session.slug)).held) return { ok: false, error: "cannot_choose_tier" };
  // L10-kk2: no plan until the facts are confirmed and none while a report is open.
  const factsRefusal = checkoutRefusal(await loadFactsGate(session.slug));
  if (factsRefusal) return { ok: false, error: factsRefusal };
  // Issue #54: launch is call-only.
  if (!(await tenantHasPhone(session.slug))) return { ok: false, error: "no_phone" };

  const subscription = await loadSubscription(session.slug);
  if (subscription.state !== "claimed" && subscription.state !== "canceled") return { ok: false, error: "cannot_choose_tier" };
  try {
    assertTransition(subscription.state, "active");
  } catch (err) {
    if (err instanceof IllegalTransitionError) return { ok: false, error: "cannot_choose_tier" };
    throw err;
  }
  // Issue #38: one plan per business, not per slug.
  if (await businessPlanHeldElsewhere(session.slug, [subscription.ownerEmail, session.email])) return { ok: false, error: "cannot_choose_tier" };
  return { ok: true, tier, subscription };
}
