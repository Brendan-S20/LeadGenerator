import type { NextRequest } from "next/server";
import { defaultPlanCheckRouteDeps, handlePlanCheckCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/plan-check`: reports half-finished plan changes (issue #62). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/plan-check", () => handlePlanCheckCron(req.headers.get("authorization"), defaultPlanCheckRouteDeps()));
}
