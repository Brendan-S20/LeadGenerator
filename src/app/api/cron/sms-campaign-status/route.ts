import type { NextRequest } from "next/server";
import { defaultSmsCampaignStatusRouteDeps, handleSmsCampaignStatusCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/sms-campaign-status`: reads each client's campaign review (issue #12). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/sms-campaign-status", () => handleSmsCampaignStatusCron(req.headers.get("authorization"), defaultSmsCampaignStatusRouteDeps()));
}
