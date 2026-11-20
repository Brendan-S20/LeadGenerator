import type { ReactNode } from "react";
import type { Tier } from "@/lib/providers/billing";
import { CANCEL_TERMS_LINE, CHECKOUT_TERMS_CONSENT, LADDER_LINE, disclosureFee, DISCLOSURE_GBP, type TierSummary } from "@/app/_lib/billing/copy";
import { checkoutLines } from "@/app/_lib/billing/checkout-lines";
import { DOMAIN_IF_WE_REGISTER } from "@/lib/render/html";

/**
 * The checkout summary page's markup, a pure render (no store, provider or
 * request), shared by the fake's page (`/checkout/fake/<id>`) and the hosted
 * provider's summary page (`/checkout/<id>`), so a test and the screenshot
 * run render exactly what the buyer gets in each mode.
 *
 * Mode-worded lines are keyed on the session's OWN flag and on whether a
 * hosted page follows (`checkoutLines`): a Stripe test session names Stripe's
 * test page, the fake's names a test plan, live shows banner A in body colors
 * and "Continue to Payment"; a session without a flag shows neither and no
 * button. The order summary (PS7 order), the domain line and the cancel line
 * above the button, and the error line never vary.
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export interface CheckoutViewProps {
  readonly tier: Tier | null;
  readonly summary: TierSummary | null;
  /** The session's own flag, from its checkout context. */
  readonly live: boolean | null;
  /** True when the button continues to the provider's hosted page (Stripe, test or live); false for the fake's approve. */
  readonly hosted: boolean;
  /** The generic failure line, when the last submit failed. */
  readonly failed: boolean;
  /** "You left the payment page. Nothing was charged.", or null (`backWithoutPayingLine`). */
  readonly leftLine: string | null;
  /** What the button submits to: the fake's approve (test) or the hosted page (live). Unused without a flag. */
  readonly action: FormAction;
  /** Issue #276: funnel analytics. The `checkout_started` marker for a live session, else absent. */
  readonly funnelMark?: ReactNode;
}

export function CheckoutView({ tier, summary, live, hosted, failed, leftLine, action, funnelMark }: CheckoutViewProps) {
  const lines = checkoutLines(live, hosted);
  return (
    <main className="checkout">
      <style>{CHECKOUT_CSS}</style>
      {funnelMark ?? null}
      {/* Test: the TEST MODE banner, full width, above the fold, in the
          warning colors (spec 4). Live: banner A in the same place, in body
          colors (spec 4.1). No flag: neither. */}
      {lines.banner?.tone === "test" ? <div className="np-banner-test">{lines.banner.text}</div> : null}

      <div className="checkout-body np-container-narrow">
        <p className="np-eyebrow">CustomerReady</p>
        {lines.banner?.tone === "body" ? <p className="np-body checkout-next">{lines.banner.text}</p> : null}

        {/* Order summary per docs/copy-funnel-spec.md section 4, PS7 order
            (INV-28 ruling 2026-09-27, sprint gg, item 7): the tier's card
            terms as separate elements, the ladder line, DISCLOSURE_FEE, then
            DISCLOSURE_GBP. The same constants the ladder reads. */}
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

        {failed ? (
          <p className="np-error" role="alert">
            That session couldn&apos;t be completed. It may already be used, or it may have expired.
          </p>
        ) : leftLine ? (
          <p className="np-error" role="status">
            {leftLine}
          </p>
        ) : null}

        {/* Spec section 4's line directly above the button (INV-28 ruling
            2026-09-27, sprint gg, item 1): the receipt's domain_line.none. */}
        <p className="np-body ownership-line">{DOMAIN_IF_WE_REGISTER}</p>

        {/* Directly above the button whenever there is one (Keeper's copy QA
            on PR #28, item 4): cancel is immediate, and no paid month is
            refunded (ADR-0025 decision 3, Terms section 8). */}
        {lines.button ? <p className="np-body cancel-terms">{CANCEL_TERMS_LINE}</p> : null}

        {/* Issue #55: the buyer is told before the button that paying is
            agreeing, with both pages linked. Stripe's own required box
            follows on its page once STRIPE_TERMS_URL_SET is on. */}
        {lines.button ? (
          <p className="np-small terms-consent">
            {CHECKOUT_TERMS_CONSENT.before}
            <a href={CHECKOUT_TERMS_CONSENT.termsHref}>{CHECKOUT_TERMS_CONSENT.terms}</a>
            {CHECKOUT_TERMS_CONSENT.between}
            <a href={CHECKOUT_TERMS_CONSENT.privacyHref}>{CHECKOUT_TERMS_CONSENT.privacy}</a>
            {CHECKOUT_TERMS_CONSENT.after}
          </p>
        ) : null}

        {lines.button ? (
          <form action={action}>
            <button type="submit" className="np-btn np-btn-primary np-btn-block">
              {lines.button}
            </button>
          </form>
        ) : null}
      </div>
    </main>
  );
}

export const CHECKOUT_CSS = `
.checkout-body{padding:32px 20px 96px}
.checkout-body h1{margin:8px 0 16px}
.checkout-next{margin:12px 0 4px;color:var(--np-ink)}
.summary{margin-bottom:20px;display:grid;gap:8px}
.summary .terms{display:grid;gap:4px;padding-bottom:10px;border-bottom:1px solid var(--np-line)}
.summary .terms-ship{margin:0;font-weight:700;color:var(--np-ink)}
.summary .terms-coming{margin:0;color:var(--np-ink-muted)}
.ownership-line{margin:20px 0 0;font-weight:700;padding-left:12px;border-left:3px solid var(--np-accent)}
.cancel-terms{margin:16px 0 0;color:var(--np-ink)}
.terms-consent{margin:8px 0 12px;color:var(--np-ink)}
.terms-consent a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.checkout-body form{margin-top:16px}
`;
