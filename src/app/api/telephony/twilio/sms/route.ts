import type { NextRequest, NextResponse } from "next/server";
import { serveSmsWebhook } from "@/app/_lib/sms/route-handler";
import { handleInboundSms } from "@/app/_lib/sms/webhook";

/**
 * `POST /api/telephony/twilio/sms`: a customer texted a tracking number
 * (issue #12, ADR-0050), or an owner texted STOP, START or HELP to
 * CustomerReady's alert number (issue #68). 404 while SMS_TEXT_BACK_LIVE and
 * GROWTH_SMS_ALERTS_LIVE are both false; 403 for any
 * delivery whose X-Twilio-Signature does not match. STOP, START and HELP are
 * handled on every text.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  return serveSmsWebhook(req, handleInboundSms);
}
