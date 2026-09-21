import { NextResponse, type NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { requestSite } from "@/app/_lib/sites/generate";
import { pageNotFoundHtml, pendingPageHtml, retryLaterPageHtml } from "@/app/_lib/sites/pages";

/**
 * Tenant site serving, generate-on-request. Sprint 2026-09-21-d,
 * `.claude/hive/STATE.md`.
 *
 * A route handler, not a page: a generated site is a complete HTML document
 * (`renderSite` in `@/lib/render/html` writes its own `<!doctype html>`
 * through `</html>`), so it cannot render as a child of `layout.tsx`'s own
 * `<html><body>` without nesting two documents. A route handler sits outside
 * the page render tree entirely and returns exactly the bytes given to it.
 *
 * The catch-all segment exists so every page of a generated site (`/`,
 * `/about`, ...) resolves here, matching the single path the middleware ever
 * rewrites to: `/site${pathname}`.
 *
 * Two rules, unchanged from what this route has always said:
 *   1. Render only from confirmed facts, never a live third-party call.
 *      ADR-0003. `requestSite` reads only the prospect and site stores.
 *   2. The host-to-tenant slug arrives from the middleware's headers and
 *      nowhere else. Reaching this route on a preview subdomain already means
 *      the share token was verified upstream; nothing here re-checks it.
 *
 * Runs in the Node runtime, never Edge: generation touches the filesystem
 * (`node:fs`) and calls the model provider, neither of which the Edge
 * middleware may do. `force-dynamic` because every response here depends on
 * mutable on-disk state that must never be cached at the framework layer;
 * `no-store` below is the actual gate, same discipline as the middleware's
 * own comment on why that header is not decoration.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function htmlResponse(body: string, status: number): NextResponse {
  return new NextResponse(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      // Second lock on the same door as the middleware's own header and the
      // `<meta name="robots">` tag `renderSite` writes when `previewBanner`
      // is true. INV-10. Unconditional here because nothing served by this
      // route is published; the day a real `published_at` exists, this
      // becomes conditional on it and on nothing else.
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function customDomainStub(host: string | null): string {
  // There is no tenants table yet, so there is no such thing as a resolved
  // custom-domain tenant to serve (ADR-0001's stated Phase 1 gap). This is
  // the same minimal, explicitly-unpublished placeholder this route has
  // always shown here; wiring the lookup is separate, later work, not part
  // of generate-on-request.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Northlight</title></head>
<body><main>
<h1>Tenant renderer</h1>
<p>host: ${host ?? "unknown"}</p>
<p>slug: custom domain</p>
</main></body></html>`;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path?: string[] }> },
): Promise<NextResponse> {
  const slug = req.headers.get("x-northlight-slug");

  if (!slug) {
    return htmlResponse(customDomainStub(req.headers.get("x-northlight-host")), 200);
  }

  const outcome = await requestSite(slug);

  if (outcome.status === "not_found") return htmlResponse(refusalBody(), 404);
  if (outcome.status === "pending") return htmlResponse(pendingPageHtml(), 200);
  if (outcome.status === "failed") return htmlResponse(retryLaterPageHtml(), 503);

  const segments = (await params).path ?? [];
  const activePath = `/${segments.join("/")}`;
  const html = outcome.pages[activePath];
  if (html === undefined) return htmlResponse(pageNotFoundHtml(), 404);
  return htmlResponse(html, 200);
}
