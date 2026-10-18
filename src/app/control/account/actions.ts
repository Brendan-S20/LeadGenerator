"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { providers } from "@/lib/providers";
import {
  billingPortalFromEnv,
  checkoutFakeAllowed,
  checkoutUsesStripe,
  isAvailableTierId,
  isBillingError,
  isTierId,
  sessionOpenedByFake,
  stripeBillingProvider,
  type SubscriptionCancelResult,
} from "@/lib/providers/billing";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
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
import { businessPlanHeldElsewhere, loadSubscription } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { checkoutRefusal, confirmFacts, loadFactsGate, reportFacts } from "@/app/_lib/accounts/fact-confirm";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { saleHoldOf } from "@/app/_lib/billing/sale-hold";

/**
 * Escape hatch for Next's `typedRoutes`, same reasoning as
 * `src/app/control/confirm/actions.ts` and `src/app/control/claim/[slug]/actions.ts`.
 */
function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/** Step 3, subscribe: tier choice calls `createCheckoutSession`. Legal from
 * "claimed" (first subscribe) and "canceled" (resubscribe), guarded by the
 * same state machine every transition in this sprint goes through, so an
 * active or past-due plan (paused included: a pause is Stripe's, the record
 * stays active) never opens a second checkout. */
export async function chooseTierAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));

  // SG1: a made-up sample never reaches checkout. First act once the tenant is known.
  refuseSampleTenant(session.slug, "checkout");
  const tier = String(formData.get("tier") ?? "");
  if (!isTierId(tier)) redirect(publicPath("/account?error=invalid_tier"));
  if (!isAvailableTierId(tier)) redirect(publicPath("/account?error=cannot_choose_tier"));

  // PB1: no checkout for a held tenant (every professional_b2b tenant, or one
  // whose pack cannot be shown), before the facts step, the subscription or
  // the billing provider. The existing not-available line.
  if ((await saleHoldOf(session.slug)).held) redirect(publicPath("/account?error=cannot_choose_tier"));

  // L10-kk2: no plan until the owner has confirmed the facts the site states,
  // and none while a report that a fact is wrong is open. `off` (the flag is
  // false) reads nothing and refuses nothing.
  const factsRefusal = checkoutRefusal(await loadFactsGate(session.slug));
  if (factsRefusal) redirect(publicPath(`/account?error=${factsRefusal}`));

  const subscription = await loadSubscription(session.slug);
  // past_due to active is a legal edge, but only for a paid invoice: a plan
  // that exists, paying or not, never opens a second checkout.
  if (subscription.state !== "claimed" && subscription.state !== "canceled") redirect(publicPath("/account?error=cannot_choose_tier"));
  try {
    assertTransition(subscription.state, "active");
  } catch (err) {
    if (err instanceof IllegalTransitionError) redirect(publicPath("/account?error=cannot_choose_tier"));
    throw err;
  }

  // Issue #38: one plan per business, not per slug. Another tenant of the
  // same business (`src/app/_lib/billing/same-business.ts`: the owner email,
  // or a shared Google place id) with an active, past-due or paused plan
  // refuses this checkout, on Stripe and on the fake alike. The existing
  // not-available line; the page says nothing about the other tenant.
  if (await businessPlanHeldElsewhere(session.slug, [subscription.ownerEmail, session.email])) {
    redirect(publicPath("/account?error=cannot_choose_tier"));
  }

  // Stripe when the deployment runs on the database with a Stripe key
  // (`checkoutUsesStripe`); files mode keeps the fake below. The gate decides
  // in the adapter: a test key opens a test session, a live key refuses until
  // BILLING_LIVE_ENABLED. Any refusal lands on the generic error line. Nothing
  // is written to disk: the summary page reads the session back from Stripe
  // (ADR-0031). Stripe sends the buyer back to the account page either way.
  //
  // One purchase per tenant (Keeper's copy QA on PR #28, item 6): this
  // tenant's recent sessions are read first. A paid one the webhook has not
  // applied yet sends the owner to the confirming state; an open one for this
  // tier is reused (our summary page, then its own hosted page) and no second
  // session is created; an open one that cannot be reused is refused with
  // its own line. The read and the create are two calls, so two requests at
  // the same moment can both find nothing; the create's derived
  // Idempotency-Key (`dedupeScope`, issue #38) makes Stripe answer both with
  // the one session.
  if (checkoutUsesStripe(process.env)) {
    const stripe = stripeBillingProvider();
    let next: string;
    try {
      const recent = await stripe.recentCheckoutsFor(session.slug);
      const paid = recent.find((c) => c.paid && c.sessionId !== subscription.activeSessionId);
      const open = recent.find((c) => c.status === "open");
      if (paid) next = `/account?checkout_session=${encodeURIComponent(paid.sessionId)}`;
      else if (open && open.tier === tier && open.hostedUrl) next = `/checkout/${encodeURIComponent(open.sessionId)}`;
      else if (open) next = "/account?error=checkout_open";
      else {
        const opened = await stripe.createCheckoutSession({
          tenantSlug: session.slug,
          tier,
          returnUrl: accountReturnUrl(originFromHeaders(await headers())),
          dedupeScope: subscription.activeSessionId ?? "none",
        });
        next = `/checkout/${encodeURIComponent(opened.sessionId)}`;
      }
    } catch (err) {
      if (isBillingError(err)) redirect(publicPath("/account?error=checkout_unavailable"));
      throw err;
    }
    redirect(publicPath(next));
  }

  // Issue #32: no Stripe here and no fake allowed (a deployment without a
  // Stripe key). Refuse before any provider is installed or called and
  // before anything is written, so no plan can start without Stripe.
  if (!checkoutFakeAllowed(process.env)) redirect(publicPath("/account?error=checkout_not_open"));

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

  // The provider that opened the session stops it (L10-gg6): a fake session
  // through the fake, any other through the Stripe adapter and its gate,
  // whatever checkout uses now.
  const sessionId = subscription.activeSessionId;
  if (sessionOpenedByFake(sessionId)) {
    // Issue #32: a fake session is never moved through the fake where the fake is not allowed.
    if (!checkoutFakeAllowed(process.env)) redirect(publicPath("/account?error=cancel_failed"));
    await currentFakeBilling().cancelSubscription(sessionId);
  } else if (!(await cancelOnStripe(session.slug, sessionId, subscription.tier))) {
    redirect(publicPath("/account?error=cancel_failed"));
  }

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
 * The customer's own cancel of a Stripe subscription: ends it now
 * (`immediately`, ADR-0025 decision 3: no final invoice, no proration, open
 * invoices voided), then moves the record through the webhook's own handler
 * with the date Stripe reports the subscription ended. The webhook's later
 * `customer.subscription.deleted` carries that same date, so it finds the
 * event already applied. False on any billing refusal or error (the gate,
 * `invoices_not_voided`, a failed read): no record change, no notice, and a
 * repeat click finishes the job.
 */
async function cancelOnStripe(slug: string, sessionId: string, tier: Parameters<typeof handleBillingEvent>[0]["tier"] | null): Promise<boolean> {
  let result: SubscriptionCancelResult;
  try {
    result = await stripeBillingProvider().subscriptions.cancel({ sessionId, timing: "immediately" });
  } catch (err) {
    if (isBillingError(err)) return false;
    throw err;
  }
  // Every active record has its tier; without one the webhook moves it instead.
  if (tier === null) return true;
  try {
    await handleBillingEvent({ type: "subscription.canceled", sessionId, tenantSlug: slug, tier, occurredAt: result.effectiveAt, test: result.test });
  } catch (err) {
    // The webhook got there first: the record is already canceled.
    if (!(err instanceof IllegalTransitionError)) throw err;
  }
  return true;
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

/**
 * The confirm step's "Confirm These Facts" (L10-kk2). The slug and the account
 * are the session's, never the form's; the form carries only the fact version
 * the page showed and the box. Refused, back to /account with the step's error
 * line, unless the version is still current and the box was ticked.
 */
export async function confirmFactsAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  refuseSampleTenant(session.slug, "claim");
  if (!FACT_CONFIRM_STEP_ENABLED) redirect(publicPath("/account"));

  const result = await confirmFacts(session.slug, {
    factsVersion: String(formData.get("factsVersion") ?? ""),
    attested: formData.get("attest") === "yes",
    accountId: session.accountId,
  });
  if (!result.ok) redirect(publicPath(`/account?error=${result.error}`));
  redirect(publicPath("/account?facts=confirmed"));
}

/**
 * The confirm step's report (L10-kk2): which facts are wrong and a note for
 * the operator. Never edits a fact. Holds this tenant's checkout until an
 * operator resolves it.
 */
export async function reportFactsAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  refuseSampleTenant(session.slug, "claim");
  if (!FACT_CONFIRM_STEP_ENABLED) redirect(publicPath("/account"));

  const result = await reportFacts(session.slug, {
    factsVersion: String(formData.get("factsVersion") ?? ""),
    fields: formData.getAll("wrong").map((v) => String(v)),
    note: String(formData.get("note") ?? ""),
    accountId: session.accountId,
  });
  if (!result.ok) redirect(publicPath(`/account?error=${result.error}`));
  redirect(publicPath("/account?facts=reported"));
}
