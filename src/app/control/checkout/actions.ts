"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { checkoutContextForAccount, contextLive, isHostedCheckoutUrl } from "@/app/_lib/billing/checkout-context";
import { saleHoldOf } from "@/app/_lib/billing/sale-hold";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * Continue to Payment (docs/copy-funnel-spec.md 4.1): sends the buyer to the
 * provider's hosted checkout page for a LIVE session. Nothing is charged
 * here; the buyer confirms on the provider's page. Refused back to the
 * summary with the error line for a session that is not live by its own
 * flag, or has no hosted page on record, and for a session that is not the
 * signed-in account's own (security review 2026-09-28, M3).
 */
export async function continueToPaymentAction(sessionId: string): Promise<void> {
  const account = await currentSession();
  const context = checkoutContextForAccount(sessionId, account?.slug);
  const hosted = context?.hostedUrl;
  // PB1: a held tenant never reaches the provider's page (the existing error line).
  const held = context ? (await saleHoldOf(context.tenantSlug)).held : false;
  if (held || contextLive(context) !== true || !hosted || !isHostedCheckoutUrl(hosted)) {
    redirect(publicPath(`/checkout/${encodeURIComponent(sessionId)}?error=checkout_failed`));
  }
  redirect(publicPath(hosted));
}
