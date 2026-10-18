import type { BillingEvent } from "@/lib/providers/billing";
import type { EmailMessage } from "@/lib/providers/email";
import { buildLiveCheckoutReceiptMessage, type LiveCheckoutCharge, type NoticeRefusal } from "@/app/_lib/accounts/customer-notices";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { holdsPlan } from "./same-business";
import { appendProcessedEventKey, defaultStoreRoot, loadSubscription, type StoreRoot } from "./store";

/**
 * Issue #38: the owner's receipt after a LIVE Stripe checkout. Called by the
 * signed webhook route after `handleBillingEvent` has taken a
 * `checkout.completed` event, applied now or already applied before.
 *
 * Exactly one email per checkout session. Once sent, the key
 * `receipt_email:<session id>` is added to the record's grow-only
 * `processedEventKeys` ledger; a replayed delivery, or a second event for the
 * same session, finds it and sends nothing. The key is written after the
 * send, never before: a send that throws leaves no key, the route answers
 * 500, and Stripe's retry sends it then. (A crash between the send and the
 * write could send it twice; it can never send zero.)
 *
 * Nothing here runs for a test-mode event: the test checkout records its
 * receipt row as before and sends nothing from the webhook. While
 * BILLING_LIVE_ENABLED is off the route refuses every live event before this
 * is reached, so today this path is dormant.
 */

export const receiptEmailKey = (sessionId: string): string => `receipt_email:${sessionId}`;

export type LiveReceiptOutcome =
  | { readonly status: "sent" }
  | { readonly status: "skipped"; readonly reason: "not_live_checkout" | "not_the_plan" | "already_sent" }
  | { readonly status: "refused"; readonly reason: NoticeRefusal | "email_unavailable" };

export interface LiveReceiptDeps {
  /** What Stripe reports the checkout charged (`stripeBillingProvider().checkoutReceiptFacts`). Throws on a failed read. */
  readonly charge: (sessionId: string) => Promise<LiveCheckoutCharge>;
  /** Sends one message; false when no sender is configured. Throws on a failed send. */
  readonly send: (slug: string, message: EmailMessage) => Promise<boolean>;
  /** The control app's origin, for the account link. */
  readonly origin: string;
  readonly siteLink?: (slug: string) => Promise<string>;
  readonly now?: Date;
  readonly root?: StoreRoot;
}

export async function sendLiveCheckoutReceipt(event: BillingEvent, deps: LiveReceiptDeps): Promise<LiveReceiptOutcome> {
  if (event.type !== "checkout.completed" || event.test) return { status: "skipped", reason: "not_live_checkout" };
  const root = deps.root ?? defaultStoreRoot();
  const record = await loadSubscription(event.tenantSlug, root);
  // Only the plan this event started: a refused duplicate never reaches here,
  // and a record already moved on (canceled, another session) gets nothing.
  if (record.activeSessionId !== event.sessionId || record.live !== true || !holdsPlan(record.state)) {
    return { status: "skipped", reason: "not_the_plan" };
  }
  const key = receiptEmailKey(event.sessionId);
  if (record.processedEventKeys.includes(key)) return { status: "skipped", reason: "already_sent" };

  const charge = await deps.charge(event.sessionId);
  const built = await buildLiveCheckoutReceiptMessage(record, charge, {
    origin: deps.origin,
    ...(deps.siteLink ? { siteLink: deps.siteLink } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  if (!built.ok) return { status: "refused", reason: built.reason };
  // SG1: a made-up sample never gets a receipt. The webhook refused it before
  // this point already; the send port's real sender refuses it again.
  refuseSampleTenant(event.tenantSlug, "transactional_email");
  if (!(await deps.send(event.tenantSlug, built.message))) return { status: "refused", reason: "email_unavailable" };
  await appendProcessedEventKey(event.tenantSlug, key, root);
  return { status: "sent" };
}
