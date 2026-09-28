"use server";

import { redirect } from "next/navigation";
import { contextLive, isHostedCheckoutUrl, loadCheckoutContext } from "@/app/_lib/billing/checkout-context";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * Continue to Payment (docs/copy-funnel-spec.md 4.1): sends the buyer to the
 * provider's hosted checkout page for a LIVE session. Nothing is charged
 * here; the buyer confirms on the provider's page. Refused back to the
 * summary with the error line for a session that is not live by its own
 * flag, or has no hosted page on record.
 */
export async function continueToPaymentAction(sessionId: string): Promise<void> {
  const context = loadCheckoutContext(sessionId);
  const hosted = context?.hostedUrl;
  if (contextLive(context) !== true || !hosted || !isHostedCheckoutUrl(hosted)) {
    redirect(publicPath(`/checkout/${encodeURIComponent(sessionId)}?error=checkout_failed`));
  }
  redirect(publicPath(hosted));
}
