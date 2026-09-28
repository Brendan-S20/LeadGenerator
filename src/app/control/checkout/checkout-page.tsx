import { providers } from "@/lib/providers";
import { billingGateOf, tierById } from "@/lib/providers/billing";
import { contextLive, loadCheckoutContext } from "@/app/_lib/billing/checkout-context";
import { backWithoutPayingLine, statusReaderOf } from "@/app/_lib/billing/checkout-lines";
import { tierSummary } from "@/app/_lib/billing/copy";
import { ensureBillingAndEmailProviders } from "@/app/_lib/billing/bootstrap";
import { CheckoutView } from "./checkout-view";

/**
 * The checkout summary page for one session, both routes: the fake's own
 * path (`/checkout/fake/<id>`, where its approve settles a TEST session) and
 * the summary a hosted provider's session lands on first (`/checkout/<id>`,
 * whose button continues to the provider's page). What renders is keyed on
 * the session's own flag in its checkout context, never on the route.
 * Called and awaited by each route page, so the page returns plain markup.
 */
export async function renderCheckoutPage({
  sessionId,
  q,
  approve,
  continueToPayment,
}: {
  sessionId: string;
  q: { error?: string; returned?: string };
  approve: (formData: FormData) => Promise<void>;
  continueToPayment: (formData: FormData) => Promise<void>;
}) {
  const context = loadCheckoutContext(sessionId);
  const live = contextLive(context);
  const tier = context ? tierById(context.tier) : null;
  const summary = tier ? tierSummary(tier.id, { billingLive: billingGateOf() === "live" }) : null;
  // The provider read happens only on the cancel return; the line needs it.
  const returned = q.returned === "1";
  if (returned) ensureBillingAndEmailProviders();
  const leftLine = returned ? await backWithoutPayingLine(sessionId, true, statusReaderOf(providers().billing)) : null;
  return (
    <CheckoutView
      tier={tier}
      summary={summary}
      live={live}
      failed={Boolean(q.error)}
      leftLine={leftLine}
      action={live === true ? continueToPayment : approve}
    />
  );
}
