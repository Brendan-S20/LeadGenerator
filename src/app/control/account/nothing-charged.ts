import { checkoutUsesStripe, stripeBillingProvider, type BillingEnv, type StripeBillingProvider } from "@/lib/providers/billing";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";

/**
 * Issue #799: the `checkout_unavailable` line says "Nothing was charged", so
 * the page proves it each time it shows the line, not when checkout failed.
 * A failed start can follow a payment our record does not show yet, and a
 * kept or refreshed address can outlive one.
 *
 * The code passes only when all of these hold: someone is signed in; the
 * record is claimed, never subscribed (a canceled plan was paid for once);
 * checkout runs on Stripe; and a read made now finds no completed checkout
 * for this tenant, of any age. Anything else, a failed read included, gets a
 * code with no line of its own: "Something went wrong."
 * Every other code passes unchanged, with no read.
 */
export const CHECKOUT_UNCONFIRMED = "checkout_unconfirmed";

export async function shownError(
  error: string | undefined,
  slug: string | null,
  record: Pick<SubscriptionRecord, "state"> | null,
  opts: { readonly env?: BillingEnv; readonly reader?: Pick<StripeBillingProvider, "hasCompletedCheckout"> } = {},
): Promise<string | undefined> {
  if (error !== "checkout_unavailable") return error;
  if (slug === null || record === null) return CHECKOUT_UNCONFIRMED;
  if (record.state !== "claimed") return CHECKOUT_UNCONFIRMED;
  const env = opts.env ?? process.env;
  if (!checkoutUsesStripe(env)) return CHECKOUT_UNCONFIRMED;
  try {
    const reader = opts.reader ?? stripeBillingProvider({ env });
    return (await reader.hasCompletedCheckout(slug)) ? CHECKOUT_UNCONFIRMED : error;
  } catch {
    return CHECKOUT_UNCONFIRMED;
  }
}
