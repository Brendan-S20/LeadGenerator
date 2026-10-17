"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkoutFakeAllowed } from "@/lib/providers/billing";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { sendCustomerEmail } from "@/app/_lib/accounts/customer-email";
import { buildReceiptMessage } from "@/app/_lib/accounts/customer-notices";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { checkoutContextForAccount, contextLive } from "@/app/_lib/billing/checkout-context";
import { saleHoldOf } from "@/app/_lib/billing/sale-hold";
import { checkoutRefusal, loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { loadSubscription } from "@/app/_lib/billing/store";
import { originFromHeaders } from "@/app/_lib/origin";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * TEST MODE approve. Calls the fake's `completeCheckout`, which delivers
 * `checkout.completed` to the app's registered handler (`billing/webhook.ts`)
 * synchronously, moving the subscription to active and the tenant to
 * published. A receipt email follows once the state is on disk, so its
 * numbers come from the same record the account page reads.
 */
export async function approveCheckoutAction(sessionId: string): Promise<void> {
  // Issue #32: only local development and tests settle through the fake.
  // Anywhere else nothing is read, installed or settled.
  if (!checkoutFakeAllowed(process.env)) redirect(publicPath("/account?error=checkout_not_open"));
  const failed = publicPath(`/checkout/fake/${encodeURIComponent(sessionId)}?error=checkout_failed`);
  // Only the signed-in account's own session (security review 2026-09-28,
  // M3): the id is a bound argument from the browser, so the context it names
  // must have been opened for this account's tenant, or nothing settles.
  const account = await currentSession();
  const context = checkoutContextForAccount(sessionId, account?.slug);
  // A session whose own flag does not say test cannot be submitted here
  // (docs/03 INV-28, sprint hh ruling: no flag, no submit; a live session
  // goes to the provider's page, never through the fake).
  if (!context || contextLive(context) !== false) redirect(failed);
  // PB1: a held tenant's checkout never settles, test mode included.
  if ((await saleHoldOf(context.tenantSlug)).held) redirect(failed);
  // KK25-C1: settle only the version the owner confirmed. The gate
  // `chooseTierAction` read, read again at settlement: a regenerate from
  // changed facts since the plan was chosen, or a report opened since, and
  // nothing settles. Off: no read, as before.
  if (checkoutRefusal(await loadFactsGate(context.tenantSlug)) !== null) redirect(failed);
  const billing = currentFakeBilling();

  try {
    await billing.completeCheckout(sessionId);
  } catch {
    redirect(failed);
  }

  // The approved `receipt` wording (INV-28 ruling 2026-09-27 item 5), from
  // the same record the account page reads. A missing fact (no preview
  // secret for the site link, no receipt line) sends nothing, and so does a
  // deployment with no sender (`email_unavailable`, M2); the checkout itself
  // already landed and the account page lists the receipt.
  const subscription = await loadSubscription(context.tenantSlug);
  const built = await buildReceiptMessage(subscription, { origin: originFromHeaders(await headers()) });
  if (built.ok) await sendCustomerEmail(context.tenantSlug, built.message);

  redirect(publicPath("/account"));
}
