import type { NextRequest } from "next/server";
import { defaultBuyerScrubRouteDeps, handleBuyerScrubCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/shop-buyer-scrub`: the daily buyer-detail retention scrub (issue #177, ruling 2026-11-12 S2). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/shop-buyer-scrub", () => handleBuyerScrubCron(req.headers.get("authorization"), defaultBuyerScrubRouteDeps()));
}
