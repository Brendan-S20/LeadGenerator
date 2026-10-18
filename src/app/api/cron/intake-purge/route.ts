import type { NextRequest } from "next/server";
import { defaultIntakePurgeRouteDeps, handleIntakePurgeCron } from "./handler";

/** `GET /api/cron/intake-purge`: the daily request retention purge (issue #39). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return handleIntakePurgeCron(req.headers.get("authorization"), defaultIntakePurgeRouteDeps());
}
