import type { NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultLeadPostDeps, handleLeadPost } from "@/app/_lib/leads/handler";

/**
 * `POST /_lead` on a tenant host, the quote form's endpoint (ADR-0028
 * decision 3). The middleware rewrites the tenant host's `/_lead` here behind
 * the same gate as the site's pages, and refuses it on the control host. The
 * whole contract, and the 404-before-the-body for every tenant whose form is
 * not live (LF5), is `handleLeadPost` in `src/app/_lib/leads/handler.ts`.
 * Today no request is live: the middleware marks every tenant request a
 * preview (`src/app/_lib/leads/inert-today.test.ts`).
 *
 * GET is the plain 404, never a 405 that confirms the path exists.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  return handleLeadPost(req, defaultLeadPostDeps(req));
}

export async function GET(): Promise<Response> {
  return new Response(refusalBody(), {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" },
  });
}
