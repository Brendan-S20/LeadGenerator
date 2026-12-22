import type { NextRequest } from "next/server";
import { defaultCallNumberReleaseRouteDeps, handleCallNumberReleaseCron } from "./handler";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/** `GET /api/cron/call-number-release`: gives back a canceled client's tracking number (issue #11). Daily from vercel.json. Contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return withCronAlert("/api/cron/call-number-release", () => handleCallNumberReleaseCron(req.headers.get("authorization"), defaultCallNumberReleaseRouteDeps()));
}
