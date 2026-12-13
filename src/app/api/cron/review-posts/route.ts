import type { NextRequest } from "next/server";
import { defaultReviewPostsRouteDeps, handleReviewPostsCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/review-posts`: the daily post of owner-approved review replies (issue #69). Contract in `./handler.ts`. Dark while either flag is false. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The batch stops starting work a minute before this (`batch-budget.ts`). */
export const maxDuration = 300;

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/review-posts", () => handleReviewPostsCron(req.headers.get("authorization"), defaultReviewPostsRouteDeps()));
}
