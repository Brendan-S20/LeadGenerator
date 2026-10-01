import type { NextRequest } from "next/server";
import { surfaceOf } from "@/app/_lib/leads/eligibility";
import { defaultNoticePageDeps, noticeResponse } from "@/app/_lib/leads/notice-page";

/**
 * `GET /_lead/privacy` on a tenant host: the quote form's privacy notice (LF1,
 * ll3b). The middleware rewrites it here behind the site's own gate. It serves
 * only while the tenant's form is live; otherwise the plain 404. Contract in
 * `src/app/_lib/leads/notice-page.ts`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return noticeResponse(req.headers.get("x-northlight-slug") ?? "", defaultNoticePageDeps(surfaceOf(req.headers)));
}
