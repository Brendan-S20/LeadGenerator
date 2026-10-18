import { checkoutUsesStripe, sessionOpenedByFake, stripeBillingProvider, type BillingEnv } from "@/lib/providers/billing";
import { isCheckoutSessionId, type StripeCheckoutContextReader } from "@/app/_lib/billing/checkout-context";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";

/**
 * The window between Stripe's success redirect and the webhook landing
 * (product review on PR #28, item 9). Stripe sends the buyer back to
 * `/account?checkout_session=<cs id>`; until the signed webhook moves the
 * record to active, the page says the payment is being confirmed and shows no
 * Choose button, so a second purchase cannot start from here.
 *
 * Shown only when all of these hold: the record is still choosable (claimed
 * or canceled); the id is a Stripe session id and not the record's own last
 * session; checkout runs on Stripe; and a read of that session from Stripe,
 * made now, says it is paid, names this tenant and is the session asked
 * about. The query alone never shows it, and nothing here moves the record:
 * only the webhook does that.
 */

export const PAYMENT_CONFIRMING_LINE = "Payment received. Confirming your plan.";

export async function paymentConfirming(
  slug: string,
  sessionIdParam: string | undefined,
  record: Pick<SubscriptionRecord, "state" | "activeSessionId">,
  opts: { readonly env?: BillingEnv; readonly reader?: StripeCheckoutContextReader } = {},
): Promise<boolean> {
  if (record.state !== "claimed" && record.state !== "canceled") return false;
  if (typeof sessionIdParam !== "string" || !isCheckoutSessionId(sessionIdParam) || sessionOpenedByFake(sessionIdParam)) return false;
  if (sessionIdParam === record.activeSessionId) return false;
  const env = opts.env ?? process.env;
  if (!checkoutUsesStripe(env)) return false;
  const reader = opts.reader ?? stripeBillingProvider({ env });
  try {
    const read = await reader.checkoutSessionContext(sessionIdParam);
    return read.sessionId === sessionIdParam && read.tenantSlug === slug && read.paid;
  } catch {
    return false;
  }
}
