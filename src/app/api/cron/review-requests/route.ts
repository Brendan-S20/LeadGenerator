import type { NextRequest } from "next/server";
import { defaultReviewCronDeps, handleReviewRequestCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/review-requests`: the hourly review request and reminder send. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/review-requests", () => handleReviewRequestCron(req.headers.get("authorization"), defaultReviewCronDeps()));
}
