"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { sessionOpenedByFake } from "@/lib/providers/billing";
import { checkoutContextForAccount, contextLive, isHostedCheckoutUrl, stripeCheckoutContextForAccount } from "@/app/_lib/billing/checkout-context";
import { saleHoldOf } from "@/app/_lib/billing/sale-hold";
import { businessPlanHeldElsewhere } from "@/app/_lib/billing/store";
import { checkoutRefusal, loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { embeddedGate } from "@/app/_lib/billing/embedded/gate";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * Continue to Payment (docs/copy-funnel-spec.md 4.1): sends the buyer to the
 * provider's hosted checkout page for a LIVE session, or for a Stripe
 * TEST-mode session (ADR-0031), whose hosted page is Stripe's own test page
 * and takes only test cards. Nothing is charged here; the buyer confirms on
 * the provider's page. Refused back to the summary with the error line for a
 * session with no flag, a fake test session (it settles through the fake's
 * approve, never a hosted page), no hosted page on record (paid or expired),
 * and for a session that is not the signed-in account's own (security
 * review 2026-09-28, M3).
 */
export async function continueToPaymentAction(sessionId: string): Promise<void> {
  const account = await currentSession();
  // ADR-0067: gate open, a summary page left open before never continues to the hosted page.
  if (account && embeddedGate(account.slug).open) redirect(publicPath("/account/billing"));
  const context = checkoutContextForAccount(sessionId, account?.slug) ?? (await stripeCheckoutContextForAccount(sessionId, account?.slug));
  const hosted = context?.hostedUrl;
  // PB1: a held tenant never reaches the provider's page (the existing error line).
  const held = context ? (await saleHoldOf(context.tenantSlug)).held : false;
  // KK25-C1: the facts gate `chooseTierAction` read, read again now, so a
  // version regenerated from changed facts after the plan was chosen, or a
  // report opened since, never goes on to payment. Off: no read, as before.
  const unconfirmed = context && !held ? checkoutRefusal(await loadFactsGate(context.tenantSlug)) !== null : false;
  // Issue #38: a session opened before another tenant of the same business
  // started its plan never goes on to payment either.
  const planElsewhere = context && !held && !unconfirmed ? await businessPlanHeldElsewhere(context.tenantSlug, [account?.email ?? null]) : false;
  const live = contextLive(context);
  const hostedMode = live === true || (live === false && !sessionOpenedByFake(sessionId));
  if (held || unconfirmed || planElsewhere || !hostedMode || !hosted || !isHostedCheckoutUrl(hosted)) {
    redirect(publicPath(`/checkout/${encodeURIComponent(sessionId)}?error=checkout_failed`));
  }
  redirect(publicPath(hosted));
}
