import type { NextRequest } from "next/server";
import { clientLegalResponse } from "@/app/_lib/legal/client-page-route";

/**
 * `GET /terms` on a tenant host (issue #74 item 6): the client site's own
 * text terms, in the business's name. The middleware
 * rewrites it here behind the site's own gate. Contract in
 * `src/app/_lib/legal/client-page-route.ts`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return clientLegalResponse("terms", req.headers);
}
