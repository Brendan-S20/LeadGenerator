/**
 * The Checkout Session behind a payment on a connected account. A refund whose
 * order is not stored yet asks this before it is retried: the `cr_shop` mark on
 * a charge is something the account holder can set, a session our checkout made
 * for that payment is what an order is recorded from. Test mode only.
 */

import { z } from "zod";
import { BillingError } from "./errors";
import { connectRequest, type StripeConnectOptions } from "./stripe-connect";
import { CheckoutSessionObject, paidSessionOf, type PaidSession } from "./stripe-connect-webhook";

const SessionList = z.object({ object: z.literal("list"), data: z.array(CheckoutSessionObject) });

/** The paid payment-mode session for this payment intent, or null when the account has none. */
export async function findGoodsSession(accountId: string, paymentIntentId: string, options: StripeConnectOptions = {}): Promise<PaidSession | null> {
  if (!/^pi_[A-Za-z0-9_]{1,200}$/.test(paymentIntentId)) throw new BillingError("invalid_request", "A session lookup needs a payment intent id.");
  const query = new URLSearchParams({ payment_intent: paymentIntentId, limit: "1" });
  const list = await connectRequest(options, "goods.findSession", { method: "GET", path: `/v1/checkout/sessions?${query}`, account: accountId }, SessionList);
  const session = list.data[0];
  if (!session || session.mode !== "payment" || session.payment_status !== "paid" || session.livemode === true) return null;
  return paidSessionOf(session);
}
