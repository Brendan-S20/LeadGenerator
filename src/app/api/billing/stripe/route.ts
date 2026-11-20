import { NextResponse, type NextRequest } from "next/server";
import { internalTenant, trackFunnelServer } from "@/app/_lib/analytics/server";
import { defaultBillingLogger, stripeBillingProvider, type BillingEvent, type StripeBillingProvider } from "@/lib/providers/billing";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { sendCustomerEmail } from "@/app/_lib/accounts/customer-email";
import { sendLiveCheckoutReceipt } from "@/app/_lib/billing/live-receipt";
import { IllegalTransitionError } from "@/app/_lib/billing/state";
import { BillingModeMismatchError, ForeignSubscriptionEventError, handleBillingEvent } from "@/app/_lib/billing/webhook";
import { controlDomainOf } from "@/app/_lib/origin";
import { alertDuplicateCheckout, defaultDuplicateAlertDeps } from "@/app/_lib/ops/duplicate-checkout-alert";
import { alertProductionError } from "@/app/_lib/ops/error-alert";

/**
 * The signed Stripe webhook (ADR-0031). Stripe POSTs here; nothing else can
 * move a subscription through this route, because every request must carry a
 * `Stripe-Signature` that verifies under STRIPE_WEBHOOK_SECRET over the exact
 * body bytes, within 300 seconds.
 *
 * Under `/api`, so the middleware never sees it and no cookie or session is
 * read. The body is read once, as bytes, before anything parses it.
 *
 *   400, empty body   any verification problem (no secret configured, no or
 *                     malformed header, stale timestamp, mismatch), a body
 *                     that is not a Stripe event, or a live-mode event while
 *                     BILLING_LIVE_ENABLED is off. Nothing is read or written.
 *   200               a verified event: applied, already applied (a replay,
 *                     by Stripe event id or by content), a type this app does
 *                     not act on, one the state machine refuses (a cancel
 *                     for a plan already canceled), or one for a subscription
 *                     other than the plan's own (logged `duplicate_checkout`
 *                     or `foreign_subscription_event` for ops). Stripe stops
 *                     retrying.
 *   500, empty body   a read from Stripe or a write that failed. Stripe
 *                     retries, so a transient fault is never lost.
 *
 * Event types acted on: `HANDLED_STRIPE_EVENT_TYPES` in
 * `src/lib/providers/billing/stripe-webhook.ts` (checkout.session.completed,
 * customer.subscription.deleted, customer.subscription.updated,
 * invoice.payment_failed, invoice.paid).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stripe's event payloads are a few kilobytes. A body past this is refused unread. */
const MAX_BODY_BYTES = 512 * 1024;

function refused(): NextResponse {
  return new NextResponse(null, { status: 400 });
}

/** A refusal by the state machine or the mode rule is final: retrying the same event cannot change it. */
function finalRefusal(err: unknown): string | null {
  // duplicate_checkout and foreign_subscription_event: ops reads these (docs/12-go-live.md, 5a).
  if (err instanceof ForeignSubscriptionEventError) return err.reason;
  if (err instanceof IllegalTransitionError) return "illegal_transition";
  if (err instanceof BillingModeMismatchError) return "mode_mismatch";
  if (err instanceof SampleRecordRefusal) return "sample_tenant";
  return null;
}

/**
 * A failure here throws, so the route answers 500 and Stripe retries the
 * delivery: the event is already refused (a replay finds the same refusal),
 * and the alert's own ledger key stops a second send once one went out.
 */
async function alertOps(event: BillingEvent, err: ForeignSubscriptionEventError): Promise<void> {
  const outcome = await alertDuplicateCheckout(
    { slug: event.tenantSlug, planSessionId: err.recordSessionId, duplicateSessionId: err.eventSessionId, eventId: event.providerEventId ?? null, live: !event.test },
    defaultDuplicateAlertDeps(),
  );
  if (outcome.status !== "sent" && outcome.status !== "already_sent") throw new Error(`duplicate checkout alert: ${outcome.status}`);
}

/**
 * The live receipt. A failed read from Stripe or a failed send throws (500,
 * Stripe retries, the applied event is a no-op the second time and the
 * receipt goes then); so does a deployment with no sender. A refusal for a
 * missing fact is logged by name and answered 200: a retry cannot add it.
 */
async function sendReceipt(event: BillingEvent, provider: StripeBillingProvider): Promise<void> {
  const outcome = await sendLiveCheckoutReceipt(event, {
    charge: (sessionId) => provider.checkoutReceiptFacts(sessionId),
    send: async (slug, message) => (await sendCustomerEmail(slug, message)).ok,
    origin: `https://${controlDomainOf()}`,
  });
  // Funnel: one count per paid plan, on the live receipt's single send (a replay reads already_sent).
  if (outcome.status === "sent" && !internalTenant(event.tenantSlug)) trackFunnelServer("checkout_completed", { tier: event.tier ?? "unknown" });
  if (outcome.status !== "refused") return;
  defaultBillingLogger({ event: "billing.error", op: "receiveWebhook", attempt: 1, ms: 0, reason: `receipt_${outcome.reason}`, sessionId: event.sessionId, tenantSlug: event.tenantSlug, mode: "live" });
  if (outcome.reason === "email_unavailable") throw new Error("live receipt: no sender");
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return refused();
  let rawBody: Uint8Array;
  try {
    rawBody = new Uint8Array(await req.arrayBuffer());
  } catch {
    return refused();
  }
  if (rawBody.byteLength === 0 || rawBody.byteLength > MAX_BODY_BYTES) return refused();

  const provider = stripeBillingProvider();
  provider.onEvent(async (event: BillingEvent) => {
    try {
      await handleBillingEvent(event);
    } catch (err) {
      const reason = finalRefusal(err);
      if (reason === null) throw err;
      defaultBillingLogger({ event: "billing.error", op: "receiveWebhook", attempt: 1, ms: 0, webhook: "ignored", reason, sessionId: event.sessionId, tenantSlug: event.tenantSlug, mode: event.test ? "test" : "live", ...(event.providerEventId ? { eventId: event.providerEventId } : {}) });
      // Issue #38: a paid duplicate reaches ops now, by email, once.
      if (err instanceof ForeignSubscriptionEventError && err.reason === "duplicate_checkout") await alertOps(event, err);
      return;
    }
    // Issue #38: the owner's receipt for a live checkout, once per session.
    // A test event, a replay that already sent it, or any other type sends nothing.
    if (event.type === "checkout.completed" && !event.test) await sendReceipt(event, provider);
  });

  try {
    const outcome = await provider.receiveWebhook({ rawBody, signature: req.headers.get("stripe-signature") });
    if (outcome.outcome === "refused") return refused();
    return NextResponse.json({ received: true });
  } catch (err) {
    const kind = (err as { kind?: unknown } | null)?.kind;
    defaultBillingLogger({
      event: "billing.error",
      op: "receiveWebhook",
      attempt: 1,
      ms: 0,
      reason: typeof kind === "string" && /^[a-z_]{1,40}$/.test(kind) ? kind : err instanceof Error ? err.name.replace(/[^A-Za-z]/g, "").slice(0, 40) : "unknown",
    });
    // Issue #57: a 5xx after the signature check reaches ops, at most once an hour.
    await alertProductionError({ failure: "stripe_webhook", route: "/api/billing/stripe", error: err });
    return new NextResponse(null, { status: 500 });
  }
}
