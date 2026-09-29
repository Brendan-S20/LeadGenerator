"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { providers } from "@/lib/providers";
import { billingPortalFromEnv, isTierId } from "@/lib/providers/billing";
import { accountReturnUrl, openCardUpdate } from "@/app/_lib/accounts/card-update";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { sendCustomerEmail } from "@/app/_lib/accounts/customer-email";
import { ACCOUNT_SESSION_COOKIE, destroySession } from "@/app/_lib/accounts/session";
import { originFromHeaders } from "@/app/_lib/origin";
import { buildCanceledMessage } from "@/app/_lib/accounts/customer-notices";
import { loadProspect } from "@/app/_lib/sites/store";
import { currentFakeBilling, ensureBillingProvider } from "@/app/_lib/billing/bootstrap";
import { checkoutSessionLive, isHostedCheckoutUrl, saveCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { assertTransition, IllegalTransitionError } from "@/app/_lib/billing/state";
import { loadSubscription } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";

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

  // SG1: a made-up sample never reaches checkout. First act once the tenant is known.
  refuseSampleTenant(session.slug, "checkout");
  const tier = String(formData.get("tier") ?? "");
  if (!isTierId(tier)) redirect(publicPath("/account?error=invalid_tier"));

  const subscription = await loadSubscription(session.slug);
  try {
    assertTransition(subscription.state, "active");
  } catch (err) {
    if (err instanceof IllegalTransitionError) redirect(publicPath("/account?error=cannot_choose_tier"));
    throw err;
  }

  ensureBillingProvider();
  const billing = providers().billing!;
  const result = await billing.createCheckoutSession({ tenantSlug: session.slug, tier });
  // The session's own mode, recorded with it (docs/03 INV-28, sprint hh
  // ruling). A hosted provider page is never the first stop: the buyer sees
  // our summary and its Continue to Payment button first (spec 4.1).
  const hosted = isHostedCheckoutUrl(result.redirectPath) ? result.redirectPath : null;
  saveCheckoutContext({
    sessionId: result.sessionId,
    tenantSlug: session.slug,
    tier,
    createdAt: new Date().toISOString(),
    live: checkoutSessionLive(result),
    ...(hosted ? { hostedUrl: hosted } : {}),
  });
  redirect(publicPath(hosted ? `/checkout/${encodeURIComponent(result.sessionId)}` : result.redirectPath));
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

  // The customer's own cancel notice, the approved `subscription_canceled`
  // wording (INV-28 ruling 2026-09-27 item 6). Sent from here and nowhere
  // else: never from a billing webhook. The cancel stands whether or not it
  // can be sent (no watched reply-to, a missing fact, no sender in this
  // deployment: `email_unavailable`, security review 2026-09-28 M2); the page
  // itself states the canceled plan either way and never says it emailed.
  const updated = await loadSubscription(session.slug);
  const prospect = await loadProspect(session.slug);
  if (prospect) {
    const built = await buildCanceledMessage(updated, {
      to: session.email,
      businessName: prospect.facts.displayName,
      tier: updated.tier,
      test: true,
    });
    if (built.ok) await sendCustomerEmail(session.slug, built.message);
  }

  redirect(publicPath("/account?canceled=1"));
}

/**
 * Past due: "Update your card" (L10-gg5, docs/03 INV-28 sprint hh ruling).
 * Opens the provider's card update page (`subscriptions.portalSession`,
 * through `billingPortalFromEnv`, the fake in files-mode development) for the
 * signed-in account's OWN subscription: the slug is the session's, the
 * checkout session id is that slug's record's. The form's fields are never
 * read, so a tampered request value cannot reach another customer's portal
 * (`openCardUpdate`). Every refusal or error, the live gate included, lands
 * on /account with the approved failure line; nothing on the way back says a
 * card was updated.
 */
export async function updateCardAction(_formData?: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));

  const outcome = await openCardUpdate(session.slug, {
    loadRecord: (slug) => loadSubscription(slug),
    portal: () => billingPortalFromEnv(process.env, () => currentFakeBilling().subscriptions),
    returnUrl: accountReturnUrl(originFromHeaders(await headers())),
  });
  if (outcome.kind !== "redirect") redirect(publicPath("/account?error=portal_unavailable"));
  redirect(publicPath(outcome.url));
}

/**
 * Sign out (security review 2026-09-28, L3). Ends the session server side
 * (`destroySession`: the file removed, or the row's expiry moved to now) so a
 * copied cookie stops working too, then clears the cookie with the same name,
 * path and flags it was set with (`/account/verify`).
 */
export async function signOutAction(_formData?: FormData): Promise<void> {
  const store = await cookies();
  const id = store.get(ACCOUNT_SESSION_COOKIE)?.value;
  if (id) await destroySession(id);
  store.set({ name: ACCOUNT_SESSION_COOKIE, value: "", httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  redirect(publicPath("/account"));
}
