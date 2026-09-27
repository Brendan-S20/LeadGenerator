import { loadCheckoutContext } from "@/app/_lib/billing/checkout-context";
import {
  CHECKOUT_BUTTON_LABEL,
  LADDER_LINE,
  TEST_MODE_BANNER,
  disclosureFee,
  DISCLOSURE_GBP,
  tierSummary,
} from "@/app/_lib/billing/copy";
import { billingGateOf, tierById } from "@/lib/providers/billing";
import { DOMAIN_IF_WE_REGISTER } from "@/lib/render/html";
import { approveCheckoutAction } from "./actions";

/**
 * The fake-checkout page. `providers().billing!.createCheckoutSession`
 * redirects here (`/checkout/fake/<sessionId>`, the fake's own path,
 * `src/lib/providers/billing/fake.ts`). Renders plainly as TEST MODE with an
 * approve button that calls the fake's `completeCheckout`.
 */
export default async function FakeCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { sessionId } = await params;
  const q = await searchParams;
  const context = loadCheckoutContext(sessionId);
  const tier = context ? tierById(context.tier) : null;
  const summary = tier ? tierSummary(tier.id, { billingLive: billingGateOf() === "live" }) : null;
  const boundApprove = approveCheckoutAction.bind(null, sessionId);

  return (
    <main className="checkout">
      <style>{CSS}</style>
      {/* TEST MODE banner: full width, above the fold, unmistakable. Wording
          is compliance-constrained (docs/copy-funnel-spec.md section 4);
          only its look is this pass's to change. */}
      <div className="np-banner-test">{TEST_MODE_BANNER}</div>

      <div className="checkout-body np-container-narrow">
        <p className="np-eyebrow">CustomerReady</p>

        {/* Order summary per docs/copy-funnel-spec.md section 4: {Tier} plan,
            then DISCLOSURE_FEE, then DISCLOSURE_GBP. No separate price line:
            DISCLOSURE_FEE already states the number, so a second one would
            repeat it rather than add to it.

            PS7 (INV-28 ruling 2026-09-27, sprint gg, item 7): before any
            billing information is taken, the summary repeats the chosen
            tier's card terms, its ship line and its Coming line as separate
            elements, and the ladder line while the ladder renders it. The
            same constants the ladder reads, never retyped. */}
        <h1 className="np-h1">{tier ? `${tier.name} plan` : "Confirm your plan"}</h1>

        <div className="np-card summary">
          {summary ? (
            <div className="terms">
              <p className="np-body terms-ship">{summary.ship}</p>
              {summary.coming ? <p className="np-small terms-coming">{summary.coming}</p> : null}
            </div>
          ) : null}
          <div className="terms">
            <p className="np-body terms-ship">{LADDER_LINE.ship}</p>
            <p className="np-small terms-coming">{LADDER_LINE.coming}</p>
          </div>
          {tier ? <p className="np-disclosure">{disclosureFee(tier)}</p> : null}
          <p className="np-disclosure">{DISCLOSURE_GBP}</p>
        </div>

        {q.error ? (
          <p className="np-error" role="alert">
            That session couldn&apos;t be completed. It may already be used, or it may have expired.
          </p>
        ) : null}

        {/* Spec section 4's line directly above the button: this is the
            moment a buyer expects the terms to change on him. INV-28 ruling
            2026-09-27 (sprint gg) item 1: the conditional domain sentence,
            the receipt's domain_line.none, from the one constant both read.
            It claims only what ADR-0013 decisions 1, 2 and 5 do if we
            register a domain, and nothing about when or whether. */}
        <p className="np-body ownership-line">{DOMAIN_IF_WE_REGISTER}</p>

        <form action={boundApprove}>
          <button type="submit" className="np-btn np-btn-primary np-btn-block">
            {CHECKOUT_BUTTON_LABEL}
          </button>
        </form>
      </div>
    </main>
  );
}

const CSS = `
.checkout-body{padding:32px 20px 96px}
.checkout-body h1{margin:8px 0 16px}
.summary{margin-bottom:20px;display:grid;gap:8px}
.summary .terms{display:grid;gap:4px;padding-bottom:10px;border-bottom:1px solid var(--np-line)}
.summary .terms-ship{margin:0;font-weight:700;color:var(--np-ink)}
.summary .terms-coming{margin:0;color:var(--np-ink-muted)}
.ownership-line{margin:20px 0 0;font-weight:700;padding-left:12px;border-left:3px solid var(--np-accent)}
.checkout-body form{margin-top:16px}
`;
