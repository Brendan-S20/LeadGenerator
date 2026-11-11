import type { NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { handleCheckoutPost } from "@/app/_lib/shop/checkout-post";

/**
 * `POST /_checkout` on a tenant host: the step from the cart to Stripe Checkout (issue #177). The
 * middleware rewrites the tenant host's `/_checkout` here behind the same gate as
 * the site's pages (the preview share token, or a published host), and
 * refuses it on the control host. The contract is `handleCheckoutPost`.
 *
 * GET is the plain 404, never a 405 that confirms the path exists.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  return handleCheckoutPost(req);
}

export async function GET(): Promise<Response> {
  return new Response(refusalBody(), {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" },
  });
}
