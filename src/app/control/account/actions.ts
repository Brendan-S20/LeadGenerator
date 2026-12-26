"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { providers } from "@/lib/providers";
import {
  billingPortalFromEnv,
  checkoutFakeAllowed,
  checkoutUsesStripe,
  isBillingError,
  leftNothingChanged,
  sessionOpenedByFake,
  stripeBillingProvider,
  type SubscriptionControls,
} from "@/lib/providers/billing";
import { accountReturnUrl, openCardUpdate } from "@/app/_lib/accounts/card-update";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ACCOUNT_SESSION_COOKIE, destroySession } from "@/app/_lib/accounts/session";
import { originFromHeaders } from "@/app/_lib/origin";
import { currentFakeBilling, ensureBillingProvider } from "@/app/_lib/billing/bootstrap";
import { checkoutSessionLive, isHostedCheckoutUrl, saveCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { assertTransition, IllegalTransitionError } from "@/app/_lib/billing/state";
import { loadSubscription } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { confirmFacts, reportFacts } from "@/app/_lib/accounts/fact-confirm";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { planChangeControlsFor, planChangeTargets } from "@/app/_lib/billing/plan-change";
import { shopAddonChosen } from "@/app/_lib/billing/plan-extras";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { embeddedGate } from "@/app/_lib/billing/embedded/gate";
import { checkoutPreflight } from "@/app/_lib/billing/embedded/checkout-preflight";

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
  // Issue #181: the store add-on, only when its box was ticked and SHOP_ENABLED, Stripe and the mode all sell it.
  const shopAddon = shopAddonChosen(formData);

  // ADR-0067: with the embedded gate open (the test tenant, never production) this
  // owner pays on our own page; the hosted path below is never reached. It sells no add-on.
  if (embeddedGate(session.slug).open) {
    if (shopAddon) redirect(publicPath("/account?error=cannot_choose_tier"));
    redirect(publicPath(`/account/billing/pay?tier=${encodeURIComponent(String(formData.get("tier") ?? ""))}`));
  }

  // Every pre-provider check (tier, sale hold, facts, phone, state, one plan
  // per business) lives in `checkoutPreflight`, shared with embedded billing
  // so the two paths cannot drift. Its refusals are this page's error codes.
  const preflight = await checkoutPreflight(session, String(formData.get("tier") ?? ""));
  if (!preflight.ok) redirect(publicPath(`/account?error=${preflight.error}`));
  const { tier, subscription } = preflight;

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
      // An open session is reused only without the add-on: it cannot have gained a line the owner just ticked (#181).
      else if (open && open.tier === tier && open.hostedUrl && !shopAddon) next = `/checkout/${encodeURIComponent(open.sessionId)}`;
      else if (open) next = "/account?error=checkout_open";
      else {
        const opened = await stripe.createCheckoutSession({
          tenantSlug: session.slug,
          tier,
          returnUrl: accountReturnUrl(originFromHeaders(await headers())),
          dedupeScope: subscription.activeSessionId ?? "none",
          ...(shopAddon ? { shopAddon: true } : {}),
        });
        next = `/checkout/${encodeURIComponent(opened.sessionId)}`;
      }
    } catch (err) {
      if (isBillingError(err)) {
        // Issue #799: one line for the operator, enum values and the slug only. Never the message (it can carry Stripe's text), a key, a price, a session or an email.
        console.error(JSON.stringify({ event: "checkout.unavailable", slug: session.slug, kind: err.kind, code: err.code }));
        redirect(publicPath("/account?error=checkout_unavailable"));
      }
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

/**
 * Cancel: at the end of the paid period, no retention tricks (issue #52,
 * Brendan 2026-10-18). Legal from "active" and "past_due"; month to month is
 * honored by there being no penalty and no confirmation dark pattern, just a
 * guarded transition and a plain result.
 *
 * The click only schedules the cancel (`timing: "at_period_end"`). It fires
 * no `subscription.canceled`: the record stays as it is, the site stays up,
 * and Stripe sends `customer.subscription.deleted` when the paid period ends,
 * which the webhook turns into the cancel and the unpublish. The account page
 * then reads the scheduled cancel from the provider and shows the date the
 * site comes down (`site_line.takedown_scheduled`) in place of the button.
 *
 * No email is sent from the click: `buildCanceledMessage` composes only for a
 * canceled record, which this no longer is. Whether the approved notice's
 * `at_period_end` branch goes out at the click is Brendan's and the
 * compliance officer's call (issue #52 PR).
 */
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

  // The provider that opened the session schedules it (L10-gg6): a fake
  // session through the fake, any other through the Stripe adapter and its
  // gate, whatever checkout uses now.
  const sessionId = subscription.activeSessionId;
  let outcome: CancelOutcome;
  if (sessionOpenedByFake(sessionId)) {
    // Issue #32: a fake session is never moved through the fake where the fake is not allowed.
    if (!checkoutFakeAllowed(process.env)) redirect(publicPath("/account?error=cancel_failed"));
    outcome = await scheduleCancel(currentFakeBilling().subscriptions, sessionId);
  } else {
    outcome = await scheduleCancel(stripeBillingProvider().subscriptions, sessionId);
  }
  if (outcome === "pending_charges") redirect(publicPath("/account?error=cancel_pending_charges"));
  if (outcome === "failed") redirect(publicPath("/account?error=cancel_failed"));
  if (outcome === "already_canceled") redirect(publicPath("/account?error=cancel_already"));
  // Issue #897: the outcome is unknown, so the page must not say nothing changed.
  if (outcome === "unknown") redirect(publicPath("/account?error=cancel_unknown"));
  redirect(publicPath("/account?cancel=scheduled"));
}

export type CancelOutcome = "scheduled" | "pending_charges" | "failed" | "already_canceled" | "unknown";

/**
 * Schedules the cancel at the end of the paid period. A repeat click on a
 * scheduled cancel is answered unchanged by the provider and reads as
 * scheduled. `pending_charges` (L6: Stripe would collect pending invoice items
 * at the period end) is its own outcome, so the page says why instead of a
 * generic failure. `failed` is a billing error the provider marked as having
 * changed nothing; every other one is `unknown` (a timeout, say, that may
 * have landed). A plan Stripe already has as canceled is its own outcome.
 */
export async function scheduleCancel(controls: Pick<SubscriptionControls, "cancel">, sessionId: string): Promise<CancelOutcome> {
  try {
    await controls.cancel({ sessionId, timing: "at_period_end" });
    return "scheduled";
  } catch (err) {
    if (isBillingError(err)) {
      if (err.code === "pending_charges") return "pending_charges";
      if (err.code === "subscription_canceled") return "already_canceled";
      return leftNothingChanged(err) ? "failed" : "unknown";
    }
    throw err;
  }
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

  // ADR-0067: gate open, the card is updated on our own page and the portal is never opened.
  if (embeddedGate(session.slug).open) redirect(publicPath("/account/billing"));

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
  // ADR-0041: a draft's facts confirmed, and whether the draft went live.
  if (result.published === "promoted") redirect(publicPath("/account?facts=published"));
  if (result.published === "not_promoted") redirect(publicPath("/account?facts=publish_waiting"));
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

/**
 * The plan change confirm page's button (issue #62, ADR-0037). The slug and
 * the session id are the signed-in account's own; the form carries only the
 * tier and the preview's proration date, so the amount charged is the amount
 * the page showed. The record's tier moves on the webhook, not here.
 */
export async function changePlanAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  refuseSampleTenant(session.slug, "checkout");
  // ADR-0067: gate open, the old plan change never runs; the change is made on /account/billing.
  if (embeddedGate(session.slug).open) redirect(publicPath("/account/billing"));

  const tier = String(formData.get("tier") ?? "");
  const prorationDate = new Date(String(formData.get("prorationDate") ?? ""));
  const subscription = await loadSubscription(session.slug);
  const target = planChangeTargets(subscription).find((t) => t.id === tier);
  const sessionId = subscription.activeSessionId;
  if (!target || !sessionId) redirect(publicPath("/account?error=plan_change_failed"));
  const controls = planChangeControlsFor(sessionId);
  if (!controls) redirect(publicPath("/account?error=plan_change_failed"));

  try {
    await controls.changePlan({ sessionId, tier: target.id, prorationDate });
  } catch (err) {
    if (isBillingError(err)) {
      // An old preview: back to the confirm page, which reads a fresh one and says why.
      if (err.code === "preview_expired") redirect(publicPath(`/account/plan?tier=${target.id}&expired=1`));
      redirect(publicPath(`/account?error=${err.code === "payment_failed" ? "plan_payment_failed" : "plan_change_failed"}`));
    }
    throw err;
  }
  redirect(publicPath("/account?plan=changed"));
}

/**
 * Adds or removes the store add-on on a running plan (issue #181, ADR-0060),
 * from its confirm page, which carries the preview's proration date. Adding
 * needs the ticked box and an offer this deployment can sell
 * (`shopAddonChosen`); removing needs only SHOP_ENABLED.
 */
export async function shopAddonAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  refuseSampleTenant(session.slug, "checkout");
  if (embeddedGate(session.slug).open) redirect(publicPath("/account/billing"));

  const on = formData.get("addon") === "add";
  if (!shopEnabled() || (on && !shopAddonChosen(formData))) redirect(publicPath("/account?addon=failed"));
  const subscription = await loadSubscription(session.slug);
  const sessionId = subscription.state === "active" ? subscription.activeSessionId : null;
  const controls = sessionId ? planChangeControlsFor(sessionId) : null;
  if (!sessionId || !controls) redirect(publicPath("/account?addon=failed"));

  try {
    const shown = String(formData.get("credit") ?? "");
    await controls.setShopAddon({ sessionId, on, prorationDate: new Date(String(formData.get("prorationDate") ?? "")), ...(!on && /^[0-9]{1,9}$/.test(shown) ? { shownCreditCents: Number(shown) } : {}) });
  } catch (err) {
    if (!isBillingError(err)) throw err;
    // An old preview: back to the confirm page, which reads a fresh one and says why.
    if (err.code === "preview_expired") redirect(publicPath(`/account/plan/shop?do=${on ? "add" : "remove"}&expired=1`));
    if (err.code === "addon_out_of_date") redirect(publicPath("/account?addon=stale"));
    if (err.code === "addon_credit_pending") redirect(publicPath("/account?addon=credit_pending"));
    if (err.code === "payment_failed") redirect(publicPath("/account?addon=declined"));
    // Which unsure line: only an add that charges today speaks of the card. A missing `due` reads as that one.
    const due = String(formData.get("due") ?? "");
    const unsure = on && due !== "credit" && due !== "next_bill" ? "unsure" : "unsure_change";
    redirect(publicPath(`/account?addon=${leftNothingChanged(err) ? "failed" : unsure}`));
  }
  redirect(publicPath(`/account?addon=${on ? "added" : "removed"}`));
}
