import { isBillingError, tierById, type PlanChangePreview } from "@/lib/providers/billing";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { planChangeControlsFor, planChangeTargets } from "@/app/_lib/billing/plan-change";
import { redirect } from "next/navigation";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { embeddedGate } from "@/app/_lib/billing/embedded/gate";
import { ACCOUNT_CSS } from "../view";
import { changePlanAction } from "../actions";
import { PlanChangeView } from "./view";

/**
 * /account/plan?tier=<id>: the plan change confirm page (issue #62,
 * ADR-0037). Reads the provider's own preview of this change (Stripe's
 * invoice preview, or the fake's) and shows the new price, today's charge or
 * the credit, and the proration rule before the one button. Every refusal,
 * of the record or the provider, shows the unavailable line and changes
 * nothing.
 */
export default async function PlanChangePage({ searchParams }: { searchParams: Promise<{ tier?: string; expired?: string }> }) {
  const q = await searchParams;
  const session = await currentSession();
  if (!session) {
    return (
      <main className="account np-container-narrow">
        <style>{ACCOUNT_CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">Not signed in</h1>
        <p className="np-body">Use the link from your claim email, or claim your site again to get a fresh one.</p>
      </main>
    );
  }

  // ADR-0067: with the embedded gate open, plan changes happen on /account/billing.
  // This page names the card processor, so it never renders there; nothing is read first.
  if (embeddedGate(session.slug).open) redirect("/account/billing" as Parameters<typeof redirect>[0]);

  const subscription = await loadSubscription(session.slug);
  const target = isSampleSlug(session.slug) ? undefined : planChangeTargets(subscription).find((t) => t.id === q.tier);
  const sessionId = subscription.activeSessionId;
  const controls = sessionId ? planChangeControlsFor(sessionId) : null;
  let preview: PlanChangePreview | null = null;
  if (target && sessionId && controls) {
    try {
      preview = await controls.previewPlanChange({ sessionId, tier: target.id });
    } catch (err) {
      if (!isBillingError(err)) throw err;
    }
  }
  const from = subscription.tier ? tierById(subscription.tier) : null;
  // Issue #597: asking for the plan already held is not a refusal; say so instead of the unpaid-bill line.
  const current = subscription.state === "active" && subscription.tier !== null && q.tier === subscription.tier;
  return <PlanChangeView from={from} to={target ?? null} preview={preview} action={changePlanAction} expired={q.expired === "1"} current={current} />;
}
