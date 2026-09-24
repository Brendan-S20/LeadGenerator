"use server";

import { redirect } from "next/navigation";
import { providers } from "@/lib/providers";
import { tierById } from "@/lib/providers/billing";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { loadCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { loadSubscription } from "@/app/_lib/billing/store";
import { DISCLOSURE_GBP } from "@/app/_lib/billing/copy";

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
  const billing = currentFakeBilling();

  try {
    await billing.completeCheckout(sessionId);
  } catch {
    redirect(publicPath(`/checkout/fake/${encodeURIComponent(sessionId)}?error=checkout_failed`));
  }

  const subscription = await loadSubscription(subscriptionSlugFromReceipt(sessionId));
  if (subscription.ownerEmail && subscription.tier) {
    const tier = tierById(subscription.tier);
    const receipt = subscription.receipts.at(-1);
    await providers().email!.send({
      to: subscription.ownerEmail,
      template: "receipt",
      data: {
        tenantSlug: subscription.slug,
        tierName: tier.name,
        amountUsd: tier.priceUsd,
        periodStart: new Date(receipt?.at ?? subscription.startedAt ?? new Date().toISOString()),
        // `gbpDisclosure` (`src/lib/providers/email/templates.ts`) is the free-
        // GBP disclosure specifically, not the fee line: a real renderer needs
        // both `Tier`/`amountUsd` (already above, for DISCLOSURE_FEE's numbers)
        // and this, per docs/copy-funnel-spec.md section 5's three-part body.
        gbpDisclosure: DISCLOSURE_GBP,
        test: true,
      },
    });
  }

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
