import type { NextRequest } from "next/server";
import { defaultPurgeRouteDeps, handlePurgeCron } from "./handler";

/**
 * `GET /api/cron/purge`: the INV-10 purge check, dry run only. The whole
 * contract and the reason it is unscheduled are in `./handler.ts`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return handlePurgeCron(req.headers.get("authorization"), defaultPurgeRouteDeps());
}
