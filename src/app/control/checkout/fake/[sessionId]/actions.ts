"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { providers } from "@/lib/providers";
import { buildReceiptMessage } from "@/app/_lib/accounts/customer-notices";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { contextLive, loadCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { loadSubscription } from "@/app/_lib/billing/store";
import { originFromHeaders } from "@/app/_lib/origin";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * TEST MODE approve. Calls the fake's `completeCheckout`, which delivers
 * `checkout.completed` to the app's registered handler (`billing/webhook.ts`)
 * synchronously, moving the subscription to active and the tenant to
 * published. A receipt email follows once the state is on disk, so its
 * numbers come from the same record the account page reads.
 */
export async function approveCheckoutAction(sessionId: string): Promise<void> {
  // A session whose own flag does not say test cannot be submitted here
  // (docs/03 INV-28, sprint hh ruling: no flag, no submit; a live session
  // goes to the provider's page, never through the fake).
  if (contextLive(loadCheckoutContext(sessionId)) !== false) {
    redirect(publicPath(`/checkout/fake/${encodeURIComponent(sessionId)}?error=checkout_failed`));
  }
  const billing = currentFakeBilling();

  try {
    await billing.completeCheckout(sessionId);
  } catch {
    redirect(publicPath(`/checkout/fake/${encodeURIComponent(sessionId)}?error=checkout_failed`));
  }

  // The approved `receipt` wording (INV-28 ruling 2026-09-27 item 5), from
  // the same record the account page reads. A missing fact (no preview
  // secret for the site link, no receipt line) sends nothing; the checkout
  // itself already landed and the account page lists the receipt.
  const subscription = await loadSubscription(subscriptionSlugFromReceipt(sessionId));
  const built = await buildReceiptMessage(subscription, { origin: originFromHeaders(await headers()) });
  if (built.ok) await providers().email!.send(built.message);

  redirect(publicPath("/account"));
}

/** The slug is not on the action's own arguments (only the session id is),
 * and `loadSubscription` reads by slug. The checkout context cache carries
 * the slug this session was opened for; falling back to an empty string is
 * safe because `loadSubscription("")` on a missing file returns an empty
 * record with no owner email, so the receipt email above is simply skipped. */
function subscriptionSlugFromReceipt(sessionId: string): string {
  return loadCheckoutContext(sessionId)?.tenantSlug ?? "";
}
