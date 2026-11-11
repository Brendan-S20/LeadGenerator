import { NextResponse, type NextRequest } from "next/server";
import { isOrderEvent, readConnectWebhook } from "@/lib/providers/billing/stripe-connect-webhook";
import { handleConnectEvent } from "@/app/_lib/shop/connect";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { defaultOrderDeps, handleOrderEvent } from "@/app/_lib/shop/orders";
import { appOrderStore } from "@/app/_lib/shop/orders-wiring";
import { appConnectStore } from "@/app/_lib/shop/wiring";

/**
 * The signed Stripe Connect webhook (issue #174, ADR-0051). A separate
 * endpoint from the platform subscription webhook at /api/billing/stripe,
 * with its own signing secret, STRIPE_CONNECT_WEBHOOK_SECRET, which must
 * differ from STRIPE_WEBHOOK_SECRET.
 *
 * Under `/api`, so the middleware never sees it and no cookie or session is
 * read. The body is read once, as bytes, before anything parses it.
 *
 *   400, empty body   no secret, the same secret as the platform endpoint, a
 *                     missing, malformed, stale or forged signature, a body
 *                     that is not a Connect event, or a live-mode event.
 *                     Nothing is read or written.
 *   200               a verified event: applied, a replay (by event id), an
 *                     older status than the one stored, an account we do not
 *                     hold, an update while SHOP_ENABLED is off, or a type
 *                     this phase does not act on.
 *   500, empty body   no store wired, or a write that failed. Stripe retries.
 *
 * Event types acted on: account.updated and account.application.deauthorized
 * (issue #174), and checkout.session.completed and charge.refunded on a
 * connected account (issue #177: the paid order and the refund mirror). A
 * paid order is applied whatever SHOP_ENABLED says: money moved.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 512 * 1024;

const refused = () => new NextResponse(null, { status: 400 });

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

  const read = readConnectWebhook({ rawBody, signature: req.headers.get("stripe-signature"), env: process.env, now: new Date() });
  if (read.outcome === "refused") return refused();
  if (read.outcome === "ignored") return NextResponse.json({ received: true });

  const store = appConnectStore();
  if (!store) return new NextResponse(null, { status: 500 });
  if (isOrderEvent(read.event)) {
    try {
      await handleOrderEvent(read.event, defaultOrderDeps({ orders: appOrderStore(), connect: store }));
    } catch {
      return new NextResponse(null, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }
  // With the shop off no account was made, so an update has nothing to change.
  if (read.event.type === "account.updated" && !shopEnabled()) return NextResponse.json({ received: true });
  try {
    await handleConnectEvent(read.event, { store });
  } catch {
    return new NextResponse(null, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
