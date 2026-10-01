import type { NextRequest } from "next/server";
import { defaultLeadPurgeRouteDeps, handleLeadPurgeCron } from "./handler";

/** `GET /api/cron/leads-purge`: the daily quote-request retention purge. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return handleLeadPurgeCron(req.headers.get("authorization"), defaultLeadPurgeRouteDeps());
}
