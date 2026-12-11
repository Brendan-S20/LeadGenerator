import type { PlanChangePreview, Tier } from "@/lib/providers/billing";
import {
  PLAN_CHANGE_BACK,
  PLAN_CHANGE_DOWNGRADE_LINE,
  PLAN_CHANGE_EXPIRED_LINE,
  PLAN_CHANGE_HEADING,
  PLAN_CHANGE_RULE_LINE,
  PLAN_CHANGE_TEST_LINE,
  PLAN_CHANGE_UNAVAILABLE_LINE,
  planChangeAlreadyLine,
  planChangeAmountLine,
  planChangeButtonLabel,
  planChangePriceLine,
  planChangeTitle,
} from "@/app/_lib/billing/plan-change-copy";
import { ACCOUNT_CSS } from "../view";

type FormAction = (formData: FormData) => void | Promise<void>;

/**
 * The confirm page's markup, a pure render (issue #62), so a test and the
 * screenshot run render exactly what the owner sees. The button renders only
 * with a preview in hand: the price and the proration are on the page before
 * anything can run.
 */
export function PlanChangeView({
  from,
  to,
  preview,
  action,
  expired = false,
  current = false,
}: {
  from: Tier | null;
  to: Tier | null;
  preview: PlanChangePreview | null;
  action: FormAction;
  /** The owner pressed the button on a preview over 30 minutes old: this is a fresh one, and the line says so. */
  expired?: boolean;
  /** Issue #597: the requested tier is the owner's current plan on an active subscription. */
  current?: boolean;
}) {
  const ready = from !== null && to !== null && preview !== null && preview.toTier === to.id;
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <style>{PLAN_CSS}</style>
      <header>
        <a href="/account" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{ready ? planChangeTitle(from, to) : PLAN_CHANGE_HEADING}</h1>
      </header>
      {ready && expired ? (
        <p className="np-error plan-expired" role="alert">
          {PLAN_CHANGE_EXPIRED_LINE}
        </p>
      ) : null}
      {ready ? (
        <section className="np-card plan-change">
          {preview.test ? (
            <p className="plan-test">
              <span className="test-marker">TEST</span> {PLAN_CHANGE_TEST_LINE}
            </p>
          ) : null}
          <p className="np-body plan-price">{planChangePriceLine(to)}</p>
          <p className="np-body plan-amount">{planChangeAmountLine(preview, to)}</p>
          {preview.direction === "downgrade" ? <p className="np-body">{PLAN_CHANGE_DOWNGRADE_LINE}</p> : null}
          <p className="np-small plan-rule">{PLAN_CHANGE_RULE_LINE}</p>
          <form action={action} className="plan-actions">
            <input type="hidden" name="tier" value={to.id} />
            <input type="hidden" name="prorationDate" value={preview.prorationDate.toISOString()} />
            <button type="submit" className="np-btn np-btn-primary">
              {planChangeButtonLabel(to)}
            </button>
            <a href="/account" className="np-btn np-btn-ghost">
              {PLAN_CHANGE_BACK}
            </a>
          </form>
        </section>
      ) : (
        <section className="np-card plan-change">
          <p className="np-body">{current && from !== null ? planChangeAlreadyLine(from) : PLAN_CHANGE_UNAVAILABLE_LINE}</p>
          <a href="/account" className="np-btn np-btn-ghost">
            Back to your account
          </a>
        </section>
      )}
    </main>
  );
}

const PLAN_CSS = `
.plan-change{display:grid;gap:14px}
.plan-change p{margin:0}
.plan-price{font-weight:800}
.plan-test{font-size:14px}
.plan-rule{color:var(--np-ink-muted)}
.plan-expired{margin:0 0 16px}
.plan-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:6px}
@media (max-width:640px){
  .plan-actions{flex-direction:column;align-items:stretch}
  .plan-actions .np-btn{text-align:center}
}
`;
