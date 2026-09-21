import { loadCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { CHECKOUT_BUTTON_LABEL, TEST_MODE_BANNER, disclosureFee, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import { tierById } from "@/lib/providers/billing";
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
  const boundApprove = approveCheckoutAction.bind(null, sessionId);

  return (
    <main className="checkout">
      <style>{CSS}</style>
      <div className="banner">{TEST_MODE_BANNER}</div>

      {/* Order summary per docs/copy-funnel-spec.md section 4: {Tier} plan,
          then DISCLOSURE_FEE, then DISCLOSURE_GBP. No separate price line:
          DISCLOSURE_FEE already states the number, so a second one would
          repeat it rather than add to it. */}
      <h1>{tier ? `${tier.name} plan` : "Confirm your plan"}</h1>
      {tier ? <p className="disclosure">{disclosureFee(tier)}</p> : null}
      <p className="disclosure">{DISCLOSURE_GBP}</p>

      {q.error ? (
        <p className="error" role="alert">
          That session couldn&apos;t be completed. It may already be used, or it may have expired.
        </p>
      ) : null}

      <form action={boundApprove}>
        <button type="submit">{CHECKOUT_BUTTON_LABEL}</button>
      </form>
    </main>
  );
}

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
.checkout{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:520px;margin:0 auto;padding:0 0 96px;color:#14201b}
.banner{width:100%;background:#a3271f;color:#fff;text-align:center;font-weight:700;
  letter-spacing:.02em;padding:12px 16px;font-size:14px}
h1{font-size:24px;margin:28px 20px 6px}
.price{font-size:20px;font-weight:700;margin:0 20px 10px}
.disclosure{font-size:13px;color:#576460;margin:0 20px 10px}
.error{color:#a3271f;margin:0 20px 14px}
form{margin:24px 20px 0}
button{width:100%;padding:14px;border-radius:8px;border:1px solid #14201b;background:#14201b;
  color:#fff;font-size:16px;font-weight:600}
@media (prefers-color-scheme:dark){
  .checkout{color:#f2f4f3;background:#14201b}
  button{background:#f2f4f3;color:#14201b;border-color:#f2f4f3}
}
`;
