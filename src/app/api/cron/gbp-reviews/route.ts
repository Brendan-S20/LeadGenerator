import type { NextRequest } from "next/server";
import { defaultGbpReviewsRouteDeps, handleGbpReviewsCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/gbp-reviews`: the daily Growth Google review sync (issue #64). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/gbp-reviews", () => handleGbpReviewsCron(req.headers.get("authorization"), defaultGbpReviewsRouteDeps()));
}
