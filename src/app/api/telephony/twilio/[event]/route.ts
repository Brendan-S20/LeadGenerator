import { NextResponse, type NextRequest } from "next/server";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { handleTwilioWebhook } from "@/app/_lib/call-tracking/webhook";
import { callTrackingStore, webhookOrigin } from "@/app/_lib/call-tracking/wiring";
import { growthSmsDeps } from "@/app/_lib/growth-sms/wiring";
import { TWILIO_SIGNATURE_HEADER } from "@/lib/providers/telephony";
import { smsWebhookDeps } from "@/app/_lib/sms/route-handler";
import { onDialEnded } from "@/app/_lib/sms/webhook";
import { smsStore, subaccountTokenLookup } from "@/app/_lib/sms/wiring";

/**
 * `POST /api/telephony/twilio/{voice|dial|amd}`: Twilio's call webhooks for
 * call tracking (issue #11, ADR-0049), which also carry issue #68's owner
 * alerts (ADR-0052). Outside the middleware, as the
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
    {
      live: CALL_TRACKING_LIVE,
      origin: webhookOrigin(),
      env: process.env,
      store: callTrackingStore,
      // Issue #12: a number in a client subaccount is verified with that subaccount's token.
      subaccountToken: subaccountTokenLookup(),
      // Issue #12: a number is served only when its subaccount is filed under the same client.
      subaccountOwner: (sid) => smsStore().accountBySubaccount(sid),
      // Issue #12: a missed call may be offered a text. Refuses inside while SMS_TEXT_BACK_LIVE is false.
      onDialEnded: (call, number) => onDialEnded(call, number, smsWebhookDeps()),
      // Issue #68: owner text alerts. Refuses inside while GROWTH_SMS_ALERTS_LIVE is false.
      sms: growthSmsDeps(),
    },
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
