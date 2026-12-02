import { NextResponse, type NextRequest } from "next/server";
import { webhookOrigin } from "@/app/_lib/call-tracking/wiring";
import { growthSmsDeps } from "@/app/_lib/growth-sms/wiring";
import { TWILIO_SIGNATURE_HEADER } from "@/lib/providers/telephony";
import type { SmsWebhookAnswer, SmsWebhookDeps } from "./webhook";
import { loadSmsTenant, smsDeps, subaccountTokenLookup } from "./wiring";

/** Issue #12: the shared shape of the two texting routes. A delivery is a few hundred bytes of form fields. */
const MAX_BODY = 16 * 1024;

export function smsWebhookDeps(): SmsWebhookDeps {
  // A client subaccount's deliveries are verified with that subaccount's token (`subaccountTokenLookup`).
  // Issue #68: owner text alerts. Refuses inside while GROWTH_SMS_ALERTS_LIVE is false.
  return {
    ...smsDeps(),
    origin: webhookOrigin(),
    env: process.env,
    subaccountToken: subaccountTokenLookup(),
    tenant: (slug) => loadSmsTenant(slug).catch(() => null),
    ownerAlerts: growthSmsDeps(),
  };
}

export async function serveSmsWebhook(
  req: NextRequest,
  handle: (r: { search: string; params: Array<[string, string]>; signature: string | null }, deps: SmsWebhookDeps) => Promise<SmsWebhookAnswer>,
): Promise<NextResponse> {
  const raw = await req.text();
  if (raw.length > MAX_BODY) return new NextResponse("Payload too large", { status: 413 });
  const answer = await handle(
    { search: req.nextUrl.search, params: [...new URLSearchParams(raw).entries()], signature: req.headers.get(TWILIO_SIGNATURE_HEADER) },
    smsWebhookDeps(),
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
