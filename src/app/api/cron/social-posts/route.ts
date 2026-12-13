import type { NextRequest } from "next/server";
import { defaultSocialCronDeps, handleSocialPostsCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/social-posts`: the social publishing job. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The job stops leasing at `PUBLISH_RUN_BUDGET_MS`, which fits inside this. */
export const maxDuration = 300;

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/social-posts", () => handleSocialPostsCron(req.headers.get("authorization"), defaultSocialCronDeps()));
}
