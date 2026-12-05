import type { ReactNode } from "react";
import { checkoutTierSale, isTierId, tierById, tierSellable, TIERS } from "@/lib/providers/billing";
import { CANCEL_TERMS_LINE, CHECKOUT_TERMS_CONSENT, DISCLOSURE_GBP, LADDER_LINE, disclosureFee, tierSummary } from "@/app/_lib/billing/copy";
import { planChangePriceLine } from "@/app/_lib/billing/plan-change-copy";
import { DOMAIN_IF_WE_REGISTER } from "@/lib/render/html";
import type { EmbeddedBillingActions } from "@/app/_lib/billing/embedded/contract";
import { BillingPanel } from "./billing-panel";
import { BILLING_CSS } from "./billing-css";
import { BILLING, PAY, refusalLine } from "./copy";
import { PayFlow } from "./pay-flow";
import type { StripeFactory } from "./stripe-js";

/**
 * The two pages' server halves. Each `page.tsx` is three lines: it passes the
 * server actions in (typed `EmbeddedBillingActions`) and nothing else. The
 * actions refuse with `not_enabled` while the feature is off, and these pages
 * then say billing is unavailable, so nothing here reads a flag.
 */
type PageActions = EmbeddedBillingActions;

const PLANS = Object.fromEntries(TIERS.map((t) => [t.id, { name: t.name, priceUsd: t.priceUsd }]));

function Message({ children, href, label }: { children: ReactNode; href: string; label: string }) {
  return (
    <main className="bill np-container-narrow">
      <style>{BILLING_CSS}</style>
      <p className="np-eyebrow">CustomerReady</p>
      {/* The page's one heading, the same word the signed-in billing panel shows (issue #430). */}
      <h1 className="np-h1">{BILLING.heading}</h1>
      <section className="np-card bill-msg" role="status">
        <p className="np-body">{children}</p>
        <a className="np-btn np-btn-ghost" href={href}>
          {label}
        </a>
      </section>
    </main>
  );
}

/** /account/billing */
export async function BillingPage({ actions, loader }: { actions: PageActions; loader?: () => Promise<StripeFactory> }) {
  const r = await actions.readView();
  if (!r.ok) return <Message href="/account" label={PAY.toAccount}>{refusalLine(r.reason)}</Message>;
  return (
    <>
      <style>{BILLING_CSS}</style>
      <BillingPanel initial={r.value} plans={PLANS} actions={actions} loader={loader} />
    </>
  );
}

/** /account/billing/pay?tier=<id> */
export async function PayPage({ actions, tier, loader }: { actions: PageActions; tier: string | undefined; loader?: () => Promise<StripeFactory> }) {
  if (!tier || !isTierId(tier) || !tierSellable(tier, checkoutTierSale(process.env))) return <Message href="/account" label={PAY.toAccount}>{PAY.invalidPlan}</Message>;
  const r = await actions.readView();
  if (!r.ok) return <Message href="/account" label={PAY.toAccount}>{refusalLine(r.reason)}</Message>;
  if (r.value.state === "active" || r.value.state === "past_due" || r.value.state === "confirming") {
    return <Message href="/account/billing" label={PAY.toBilling}>{PAY.alreadyOn}</Message>;
  }
  const t = tierById(tier);
  const summary = tierSummary(tier);
  const c = CHECKOUT_TERMS_CONSENT;
  return (
    <>
      <style>{BILLING_CSS}</style>
      <PayFlow
        tier={tier}
        plan={{ name: t.name, priceUsd: t.priceUsd }}
        test={r.value.test}
        actions={actions}
        loader={loader}
        summary={
          <>
            <div className="np-card pay-summary">
              <p className="np-body pay-price">{planChangePriceLine(t)}</p>
              <div className="terms">
                <p className="np-body terms-ship">{summary.ship}</p>
                {summary.coming ? <p className="np-small terms-coming">{summary.coming}</p> : null}
              </div>
              <div className="terms">
                <p className="np-body terms-ship">{LADDER_LINE.ship}</p>
                <p className="np-small terms-coming">{LADDER_LINE.coming}</p>
              </div>
              <p className="np-disclosure">{disclosureFee(t)}</p>
              <p className="np-disclosure">{DISCLOSURE_GBP}</p>
            </div>
            <p className="np-body ownership-line">{DOMAIN_IF_WE_REGISTER}</p>
            <p className="np-body cancel-terms">{CANCEL_TERMS_LINE}</p>
          </>
        }
        terms={
          <span className="terms-text">
            I agree to the CustomerReady{" "}
            <a href={c.termsHref}>{c.terms}</a>
            {c.between}
            <a href={c.privacyHref}>{c.privacy}</a>
            {c.after}
          </span>
        }
      />
    </>
  );
}
