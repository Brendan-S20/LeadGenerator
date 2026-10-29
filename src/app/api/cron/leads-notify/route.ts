import type { NextRequest } from "next/server";
import { defaultLeadNotifyRouteDeps, handleLeadNotifyCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/leads-notify`: the 15-minute `lead_received` retry. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/leads-notify", () => handleLeadNotifyCron(req.headers.get("authorization"), defaultLeadNotifyRouteDeps()));
}
