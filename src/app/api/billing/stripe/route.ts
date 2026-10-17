import { NextResponse, type NextRequest } from "next/server";
import { defaultBillingLogger, stripeBillingProvider, type BillingEvent } from "@/lib/providers/billing";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { IllegalTransitionError } from "@/app/_lib/billing/state";
import { BillingModeMismatchError, ForeignSubscriptionEventError, handleBillingEvent } from "@/app/_lib/billing/webhook";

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
 * Event types acted on: checkout.session.completed,
 * customer.subscription.deleted, invoice.payment_failed, invoice.paid
 * (`src/lib/providers/billing/stripe-webhook.ts`).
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
    }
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
    return new NextResponse(null, { status: 500 });
  }
}
