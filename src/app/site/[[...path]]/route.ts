import { NextResponse, type NextRequest } from "next/server";
import { withClaimToken } from "@/app/_lib/accounts/claim-access";
import { refusalBody } from "@/app/_lib/preview-gate";
import { PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { requestSite } from "@/app/_lib/sites/generate";
import { pageNotFoundHtml, pendingPageHtml, retryLaterPageHtml } from "@/app/_lib/sites/pages";
import { defaultEligibilityDeps, surfaceOf } from "@/app/_lib/leads/eligibility";
import { serveWithLeadForm } from "@/app/_lib/leads/live-form";
import { TENANT_SITE_CSP } from "../csp";
import { INDEXABLE_HEADER } from "@/middleware";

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
/**
 * docs/03 INV-14, condition GP4a. A first request answers `pending` after 2.5
 * seconds and hands the generation to `after()` (`requestSite`), which keeps
 * this function alive until the write and the owner photo promote settle. The
 * host still ends the function at this limit, `after()` work included, so it
 * must cover a whole first generation: the generation budget the act route
 * already sizes for (180 seconds at p95 on the API channel), plus the write,
 * the re-read and the promote (variant reads, one action_log row per grant,
 * one email). 300 is the act route's value and the Vercel Pro ceiling without
 * Fluid compute, so it holds under either setting. A stored site answers in
 * milliseconds, so the limit costs nothing on an ordinary page view. A
 * function cut off here leaves the version for CF2 and the GP5 alert.
 */
export const maxDuration = 300;

function htmlResponse(
  body: string,
  status: number,
  policy: { csp: string; cacheControl: string } = { csp: TENANT_SITE_CSP, cacheControl: "no-store, private" },
  indexable = false,
): NextResponse {
  return new NextResponse(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": policy.cacheControl,
      // Second lock on the same door as the middleware's own header and the
      // `<meta name="robots">` tag `renderSite` writes when `previewBanner`
      // is true. INV-10. Unconditional here because nothing served by this
      // route is published; the day a real `published_at` exists, this
      // becomes conditional on it and on nothing else.
      "x-robots-tag": indexable ? "index, follow" : "noindex, nofollow",
      // Security review M1: a site document runs no script, so none may run.
      // On every answer, the pending, retry and 404 pages included. `../csp.ts`.
      // ADR-0028 LF6: `form-action 'self'` only on a response whose quote
      // form the serve switch turned live (`serveWithLeadForm`); every other
      // answer keeps `form-action 'none'`.
      "content-security-policy": policy.csp,
      "x-content-type-options": "nosniff",
    },
  });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path?: string[] }> },
): Promise<NextResponse> {
  const slug = req.headers.get("x-northlight-slug");

  if (!slug) {
    // No slug means no resolved tenant. There is no tenants table yet, so
    // there is no such thing as a resolved custom-domain tenant to serve
    // (ADR-0001's stated Phase 1 gap), and the middleware already refuses an
    // unknown host before it gets here. This is the second lock: fail closed
    // with the same 404 the preview gate serves, never a 200 placeholder that
    // tells a visitor this deployment answers for their host. When the
    // tenants table and custom-domain lookup ship, that is where a resolved,
    // published tenant becomes servable and indexable; an unresolved host
    // stays 404.
    return htmlResponse(refusalBody(), 404);
  }

  const outcome = await requestSite(slug);

  if (outcome.status === "not_found") return htmlResponse(refusalBody(), 404);
  if (outcome.status === "pending") return htmlResponse(pendingPageHtml(), 200);
  if (outcome.status === "failed") return htmlResponse(retryLaterPageHtml(), 503);

  const segments = (await params).path ?? [];
  const activePath = `/${segments.join("/")}`;
  const html = outcome.pages[activePath];
  if (html === undefined) return htmlResponse(pageNotFoundHtml(), 404);
  // Security review H1: the claim page requires the preview share token, and
  // a stored page cannot carry it, so the visitor's own cookie (verified by
  // the middleware before this route is reached) is added to this slug's
  // claim links per response. Nothing else in the document changes.
  const page = withClaimToken(html, slug, req.cookies.get(PREVIEW_COOKIE)?.value);
  // ADR-0028 decision 2: the stored form is inert; it goes live for this
  // response only when the tenant is live, paid and published on a public
  // surface with the switch on. Today every request is a preview, so this
  // returns the page unchanged with form-action 'none'.
  const served = await serveWithLeadForm(page, slug, defaultEligibilityDeps(surfaceOf(req.headers)));
  // ADR-0030: the middleware sets this on a resolved custom domain only, and
  // replaces or removes any value a visitor sent. Error and pending pages above
  // stay noindex.
  const indexable = req.headers.get(INDEXABLE_HEADER) === "1";
  return htmlResponse(served.html, 200, { csp: served.csp, cacheControl: served.cacheControl }, indexable);
}
