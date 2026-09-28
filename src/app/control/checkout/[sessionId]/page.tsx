import { approveCheckoutAction } from "../fake/[sessionId]/actions";
import { continueToPaymentAction } from "../actions";
import { renderCheckoutPage } from "../checkout-page";

/**
 * `/checkout/<session id>`: the order summary a hosted provider's session
 * lands on before the buyer is sent to the provider's page
 * (docs/copy-funnel-spec.md 4.1: our page shows the summary and one button;
 * the card is entered and confirmed on the provider's page). Also the
 * provider's cancel return (`?returned=1`), where "You left the payment
 * page. Nothing was charged." renders only on the provider's own read of the
 * session. Inert today: the Stripe adapter's checkout is not implemented, so
 * no session lands here yet.
 */
export default async function HostedCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ error?: string; returned?: string }>;
}) {
  const { sessionId } = await params;
  const q = await searchParams;
  return renderCheckoutPage({
    sessionId,
    q,
    approve: approveCheckoutAction.bind(null, sessionId),
    continueToPayment: continueToPaymentAction.bind(null, sessionId),
  });
}
