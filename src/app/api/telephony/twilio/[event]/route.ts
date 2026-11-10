import { NextResponse, type NextRequest } from "next/server";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { handleTwilioWebhook } from "@/app/_lib/call-tracking/webhook";
import { callTrackingStore, webhookOrigin } from "@/app/_lib/call-tracking/wiring";
import { growthSmsDeps } from "@/app/_lib/growth-sms/wiring";
import { TWILIO_SIGNATURE_HEADER } from "@/lib/providers/telephony";

/**
 * `POST /api/telephony/twilio/{voice|dial|amd|gather}`: Twilio's call webhooks for
 * call tracking (issue #11, ADR-0049) and the missed-call keypress (issue #68,
 * ADR-0050; `gather` is 404 while GROWTH_SMS_ALERTS_LIVE is false). Outside the middleware, as the
 * Stripe webhook is. 404 while CALL_TRACKING_LIVE is false; 403 for any
 * delivery whose X-Twilio-Signature does not match (`handleTwilioWebhook`).
 * Nothing about a refusal is logged but its status: no body, no number.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A Twilio delivery is a few hundred bytes of form fields. */
const MAX_BODY = 16 * 1024;

export async function POST(req: NextRequest, { params }: { params: Promise<{ event: string }> }): Promise<NextResponse> {
  const { event } = await params;
  const raw = await req.text();
  if (raw.length > MAX_BODY) return new NextResponse("Payload too large", { status: 413 });
  const fields = [...new URLSearchParams(raw).entries()];
  const answer = await handleTwilioWebhook(
    event,
    { search: req.nextUrl.search, params: fields, signature: req.headers.get(TWILIO_SIGNATURE_HEADER) },
    { live: CALL_TRACKING_LIVE, origin: webhookOrigin(), env: process.env, store: callTrackingStore, sms: growthSmsDeps() },
  );
  return new NextResponse(answer.body, {
    status: answer.status,
    headers: {
      "content-type": answer.xml ? "text/xml; charset=utf-8" : "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
