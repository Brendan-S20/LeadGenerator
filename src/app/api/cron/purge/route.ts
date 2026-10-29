import type { NextRequest } from "next/server";
import { defaultPurgeRouteDeps, handlePurgeCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/**
 * `GET /api/cron/purge`: the INV-10 purge check, dry run only. The whole
 * contract and the reason it is unscheduled are in `./handler.ts`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/purge", () => handlePurgeCron(req.headers.get("authorization"), defaultPurgeRouteDeps()));
}
