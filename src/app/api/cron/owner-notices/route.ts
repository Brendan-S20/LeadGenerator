import type { NextRequest } from "next/server";
import { defaultOwnerNoticesRouteDeps, handleOwnerNoticesCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/owner-notices`: hourly drain of the owner notice outbox (issues #64 and #69). Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/owner-notices", () => handleOwnerNoticesCron(req.headers.get("authorization"), defaultOwnerNoticesRouteDeps()));
}
