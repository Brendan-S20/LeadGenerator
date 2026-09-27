"use server";

import { redirect } from "next/navigation";
import { providers } from "@/lib/providers";
import { isTierId, tierById, type TierId } from "@/lib/providers/billing";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { currentFakeBilling, ensureBillingAndEmailProviders } from "@/app/_lib/billing/bootstrap";
import { saveCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { assertTransition, IllegalTransitionError } from "@/app/_lib/billing/state";
import { loadSubscription } from "@/app/_lib/billing/store";

/**
 * Escape hatch for Next's `typedRoutes`, same reasoning as
 * `src/app/control/confirm/actions.ts` and `src/app/control/claim/[slug]/actions.ts`.
 */
function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/** Step 3, subscribe: tier choice calls `createCheckoutSession`. Legal from
 * "claimed" (first subscribe) and "canceled" (resubscribe), guarded by the
 * same state machine every transition in this sprint goes through. */
export async function chooseTierAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));

  const tier = String(formData.get("tier") ?? "");
  if (!isTierId(tier)) redirect(publicPath("/account?error=invalid_tier"));

  const subscription = await loadSubscription(session.slug);
  try {
    assertTransition(subscription.state, "active");
  } catch (err) {
    if (err instanceof IllegalTransitionError) redirect(publicPath("/account?error=cannot_choose_tier"));
    throw err;
  }

  ensureBillingAndEmailProviders();
  const result = await providers().billing!.createCheckoutSession({ tenantSlug: session.slug, tier });
  saveCheckoutContext({ sessionId: result.sessionId, tenantSlug: session.slug, tier, createdAt: new Date().toISOString() });
  redirect(publicPath(result.redirectPath));
}

/** Cancel: immediate, no retention tricks. Legal from "active" and
 * "past_due"; month to month is honored by there being no penalty and no
 * confirmation dark pattern, just a guarded transition and a plain result. */
export async function cancelAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));

  const subscription = await loadSubscription(session.slug);
  if (!subscription.activeSessionId) redirect(publicPath("/account?error=nothing_to_cancel"));

  try {
    assertTransition(subscription.state, "canceled");
  } catch (err) {
    if (err instanceof IllegalTransitionError) redirect(publicPath("/account?error=cannot_cancel"));
    throw err;
  }

  const billing = currentFakeBilling();
  await billing.cancelSubscription(subscription.activeSessionId);

  const updated = await loadSubscription(session.slug);
  await providers().email!.send({
    to: session.email,
    template: "subscription_canceled",
    data: {
      tenantSlug: session.slug,
      tierName: tierNameOf(updated.tier),
      effectiveAt: new Date(updated.canceledAt ?? new Date().toISOString()),
      test: true,
    },
  });

  redirect(publicPath("/account?canceled=1"));
}

function tierNameOf(tierId: TierId | null): string {
  return tierId ? tierById(tierId).name : "CustomerReady";
}
