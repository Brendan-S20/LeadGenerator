import type { NextRequest } from "next/server";
import { defaultGbpManagerRouteDeps, handleGbpManagerCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/gbp-manager`: the daily Business Profile manager poll, removal retry and 5-business-day alert (issue #64). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/gbp-manager", () => handleGbpManagerCron(req.headers.get("authorization"), defaultGbpManagerRouteDeps()));
}
