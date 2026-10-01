import type { NextRequest } from "next/server";
import { defaultLeadNotifyRouteDeps, handleLeadNotifyCron } from "./handler";

/** `GET /api/cron/leads-notify`: the 15-minute `lead_received` retry. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return handleLeadNotifyCron(req.headers.get("authorization"), defaultLeadNotifyRouteDeps());
}
