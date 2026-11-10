import type { NextRequest, NextResponse } from "next/server";
import { serveSmsWebhook } from "@/app/_lib/sms/route-handler";
import { handleTextBackKeypress } from "@/app/_lib/sms/webhook";

/**
 * `POST /api/telephony/twilio/textback`: the caller's keypress after a
 * missed call was offered a text (issue #12, ADR-0050). 404 while
 * SMS_TEXT_BACK_LIVE is false; 403 for a delivery that is not signed.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  return serveSmsWebhook(req, handleTextBackKeypress);
}
