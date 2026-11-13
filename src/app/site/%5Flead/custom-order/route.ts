import type { NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultCustomOrderPostDeps, handleCustomOrderPost } from "@/app/_lib/shop/custom-order-handler";

/**
 * `POST /_lead/custom-order` on a tenant host, the custom order form's
 * endpoint (issue #178, ADR-0059). Under `/_lead`, so the middleware already
 * refuses it on the control host and puts it behind the tenant's own gate.
 * The contract, and the 404 before the body while custom orders are off, is
 * `handleCustomOrderPost`.
 *
 * GET is the plain 404, never a 405 that confirms the path exists.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  return handleCustomOrderPost(req, defaultCustomOrderPostDeps(req));
}

export async function GET(): Promise<Response> {
  return new Response(refusalBody(), {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" },
  });
}
