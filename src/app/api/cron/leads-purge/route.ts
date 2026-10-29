import type { NextRequest } from "next/server";
import { defaultLeadPurgeRouteDeps, handleLeadPurgeCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/leads-purge`: the daily quote-request retention purge. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/leads-purge", () => handleLeadPurgeCron(req.headers.get("authorization"), defaultLeadPurgeRouteDeps()));
}
