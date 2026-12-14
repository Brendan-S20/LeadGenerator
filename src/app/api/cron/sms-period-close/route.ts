import type { NextRequest } from "next/server";
import { defaultSmsPeriodCloseRouteDeps, handleSmsPeriodCloseCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/sms-period-close`: records and bills closed periods' texting usage (issue #12). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/sms-period-close", () => handleSmsPeriodCloseCron(req.headers.get("authorization"), defaultSmsPeriodCloseRouteDeps()));
}
