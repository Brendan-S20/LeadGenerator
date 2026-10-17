import { notFound } from "next/navigation";
import { checkoutFakeAllowed } from "@/lib/providers/billing";
import { continueToPaymentAction } from "../../actions";
import { renderCheckoutPage } from "../../checkout-page";
import { approveCheckoutAction } from "./actions";

/**
 * The fake-checkout page. `providers().billing!.createCheckoutSession`
 * redirects here (`/checkout/fake/<sessionId>`, the fake's own path,
 * `src/lib/providers/billing/fake.ts`). Every session the fake opens is a
 * TEST session, recorded so in its checkout context, so this renders the
 * TEST MODE banner and the approve button that calls the fake's
 * `completeCheckout` (`../../checkout-view.tsx` keys it on that flag).
 */
export default async function FakeCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ error?: string; returned?: string }>;
}) {
  // Issue #32: the fake's page exists only where the fake is allowed.
  if (!checkoutFakeAllowed(process.env)) notFound();
  const { sessionId } = await params;
  const q = await searchParams;
  return renderCheckoutPage({
    sessionId,
    q,
    approve: approveCheckoutAction.bind(null, sessionId),
    continueToPayment: continueToPaymentAction.bind(null, sessionId),
  });
}
