"use client";
// A client component because the price check, the confirm and the bank check all happen in the browser.
import { useRef, useState } from "react";
import type { EmbeddedBillingActions, EmbeddedBillingView, EmbeddedPlanPreview } from "@/app/_lib/billing/embedded/contract";
import { BILLING, money, refusalLine, type PlanFacts } from "./copy";
import { waitForView } from "./settle";
import { loadStripeJs, runNextAction, type StripeFactory } from "./stripe-js";

export interface ChangePlanProps {
  readonly view: EmbeddedBillingView;
  readonly plans: Readonly<Record<string, PlanFacts>>;
  readonly actions: Pick<EmbeddedBillingActions, "previewPlan" | "changePlan" | "readView">;
  /** The server's own view after a change is confirmed, so the page shows it. */
  readonly onSettled: (view: EmbeddedBillingView, message: string) => void;
  readonly loader?: () => Promise<StripeFactory>;
  readonly pollMs?: number;
  readonly pollMaxMs?: number;
}

type Step =
  | { readonly kind: "idle" }
  | { readonly kind: "previewing"; readonly tier: string }
  | { readonly kind: "preview"; readonly tier: string; readonly preview: EmbeddedPlanPreview; readonly expired: boolean }
  | { readonly kind: "working"; readonly tier: string; readonly preview: EmbeddedPlanPreview }
  | { readonly kind: "confirming"; readonly tier: string };

export function ChangePlan({ view, plans, actions, onSettled, loader, pollMs, pollMaxMs }: ChangePlanProps) {
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const busy = useRef(false);
  const facts = (t: string): PlanFacts => plans[t] ?? { name: "this plan", priceUsd: 0 };
  const targets = view.planTargets.filter((t) => plans[t]);
  if (targets.length === 0) return null;

  const preview = async (tier: string, expired: boolean) => {
    setError(null);
    setStep({ kind: "previewing", tier });
    try {
      const r = await actions.previewPlan(tier);
      if (r.ok) setStep({ kind: "preview", tier, preview: r.value, expired });
      else {
        setStep({ kind: "idle" });
        setError(r.reason === "unavailable" ? BILLING.previewFailed : refusalLine(r.reason));
      }
    } catch {
      setStep({ kind: "idle" });
      setError(navigator.onLine === false ? BILLING.offline : BILLING.previewFailed);
    }
  };

  const settle = async (tier: string) => {
    setStep({ kind: "confirming", tier });
    const next = await waitForView(actions.readView, (v) => v.tier === tier && v.state === "active", { intervalMs: pollMs, maxMs: pollMaxMs });
    if (next) {
      setStep({ kind: "idle" });
      onSettled(next, BILLING.changeConfirmed(facts(tier).name));
    } else setSlow(true);
  };

  const confirm = async (tier: string, p: EmbeddedPlanPreview) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setSlow(false);
    setStep({ kind: "working", tier, preview: p });
    try {
      const r = await actions.changePlan(tier, p.prorationDate);
      if (!r.ok) {
        if (r.reason === "preview_expired") {
          busy.current = false;
          await preview(tier, true);
          return;
        }
        setStep({ kind: "preview", tier, preview: p, expired: false });
        setError(r.reason === "card_declined" ? BILLING.changeDeclined : refusalLine(r.reason));
      } else if (r.value.kind === "done") {
        await settle(tier);
      } else {
        const outcome = await runNextAction(await (loader ?? loadStripeJs)(), r.value.mount);
        if (outcome.kind === "success") await settle(tier);
        else {
          setStep({ kind: "preview", tier, preview: p, expired: false });
          setError(outcome.kind === "declined" ? BILLING.changeDeclined : outcome.kind === "auth_failed" ? BILLING.changeAuthFailed : BILLING.tryLater);
        }
      }
    } catch {
      setStep({ kind: "preview", tier, preview: p, expired: false });
      setError(navigator.onLine === false ? BILLING.offline : BILLING.tryLater);
    } finally {
      busy.current = false;
    }
  };

  const open = step.kind === "preview" || step.kind === "working" ? step : null;
  const working = step.kind === "working" || step.kind === "confirming" || step.kind === "previewing";

  return (
    <section className="bill-section" id="change-plan" aria-labelledby="change-h">
      <h2 id="change-h" className="np-h2">
        {BILLING.changeHeading}
      </h2>
      <p className="np-small">{BILLING.changeIntro}</p>
      {error ? (
        <p className="np-error" role="alert">
          {error}
        </p>
      ) : null}
      <div aria-live="polite">
        {step.kind === "previewing" ? <p className="np-body">{BILLING.previewing}</p> : null}
        {step.kind === "working" ? <p className="np-body">{BILLING.changeWorking}</p> : null}
        {step.kind === "confirming" ? <p className="np-body">{slow ? BILLING.stillConfirming : BILLING.changeConfirming}</p> : null}
      </div>
      {open ? (
        <div className="np-card change-card">
          {open.kind === "preview" && open.expired ? (
            <p className="np-error" role="alert">
              {BILLING.previewExpired}
            </p>
          ) : null}
          <p className="np-body change-amount">
            {open.preview.direction === "upgrade"
              ? BILLING.chargeToday(money(open.preview.chargeNowCents, open.preview.currency), facts(open.tier).name, facts(open.tier).priceUsd)
              : BILLING.creditToday(money(open.preview.creditCents, open.preview.currency), facts(open.tier).name, facts(open.tier).priceUsd)}
          </p>
          {open.preview.direction === "downgrade" ? <p className="np-body">{BILLING.downgradeNote}</p> : null}
          <p className="np-small">{BILLING.rule}</p>
          <div className="row-actions">
            <button type="button" className="np-btn np-btn-primary" disabled={working} aria-busy={step.kind === "working"} onClick={() => void confirm(open.tier, open.preview)}>
              {BILLING.confirmChange(facts(open.tier).name)}
            </button>
            <button type="button" className="np-btn np-btn-ghost" disabled={working} onClick={() => setStep({ kind: "idle" })}>
              {BILLING.keepPlan}
            </button>
          </div>
        </div>
      ) : (
        <ul className="plan-list">
          {targets.map((t) => (
            <li key={t}>
              <button type="button" className="np-btn np-btn-ghost" disabled={working} onClick={() => void preview(t, false)}>
                {BILLING.switchTo(facts(t).name, facts(t).priceUsd)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
