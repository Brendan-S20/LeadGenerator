import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { parseBillingEvent } from "@/app/_lib/billing/event-schema";
import { ensureBillingAndEmailProviders } from "@/app/_lib/billing/bootstrap";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
import { selectDataBackend } from "@/app/_lib/data-backend";

/**
 * The webhook surface a real billing provider would deliver to. TEST MODE
 * only today: no signature verification exists because the only provider
 * registered this sprint is the fake (`src/lib/providers/billing/fake.ts`),
 * which settles in-process rather than over HTTP. This route exists so the
 * idempotency contract has one real HTTP surface to prove against by curl,
 * replaying the identical body, and so a later Stripe adapter has a route
 * already shaped like its own webhook delivery.
 *
 * `event.test !== true` is refused outright: nothing this sprint ever
 * produces a non-test event, and accepting one here would be the one place
 * a mislabeled "real" billing event could reach the state machine with no
 * signature check behind it at all.
 *
 * DEV FAKE ONLY. This route is unsigned and sits outside the middleware, and
 * a test event's tenant, tier and amount come from the request body, so
 * anyone who can reach it could move a customer's subscription. It therefore
 * answers 404 to every request unless DATA_BACKEND is files (the local dev
 * fake, which refuses to load on Vercel), before the body is read and before
 * any provider or store is touched. REPLACED BY the signed Stripe webhook
 * route once createCheckoutSession and webhook signature verification land;
 * delete this route then, do not widen it.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!devFakeBackend()) return new NextResponse(null, { status: 404 });
  ensureBillingAndEmailProviders();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  let event;
  try {
    event = parseBillingEvent(body);
  } catch (err) {
    const detail = err instanceof z.ZodError ? err.issues : String(err);
    return NextResponse.json({ ok: false, error: "invalid_event", detail }, { status: 400 });
  }

  if (!event.test) {
    return NextResponse.json({ ok: false, error: "non_test_event_refused" }, { status: 400 });
  }

  const result = await handleBillingEvent(event);
  return NextResponse.json({ ok: true, applied: result.applied, state: result.record.state });
}

/** True only when DATA_BACKEND is files. A misconfigured backend refuses too, never a guess. */
function devFakeBackend(): boolean {
  try {
    return selectDataBackend() === "files";
  } catch {
    return false;
  }
}
