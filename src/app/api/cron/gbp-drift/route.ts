import type { NextRequest } from "next/server";
import { defaultGbpDriftRouteDeps, handleGbpDriftCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/gbp-drift`: the daily read-only Command drift check (issue #64, slice 64-B). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/gbp-drift", () => handleGbpDriftCron(req.headers.get("authorization"), defaultGbpDriftRouteDeps()));
}
