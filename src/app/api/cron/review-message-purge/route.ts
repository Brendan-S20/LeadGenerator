import type { NextRequest } from "next/server";
import { defaultReviewMessagePurgeDeps, handleReviewMessagePurgeCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/review-message-purge`: deletes old review email Message-ID records (issue #65). Daily in vercel.json. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/review-message-purge", () => handleReviewMessagePurgeCron(req.headers.get("authorization"), defaultReviewMessagePurgeDeps()));
}
