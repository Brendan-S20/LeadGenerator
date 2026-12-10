import { NextResponse } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { SAMPLES_GALLERY_APPROVED } from "../../../_components/launch-flags";
import { readySamples, samplePage, SAMPLE_SLUG } from "../../_lib/build";
import { withSampleShareImage } from "../../_lib/document";

/**
 * `/samples/<slug>[/<page>]` on the control host: one page of a made-up
 * sample business. docs/03, INV-10, ruling 2026-09-29 (sprint kk), SG5.
 *
 * Control host only, by construction: the middleware rewrites every control
 * host path to `/control/...` and every tenant host path to `/site/...`, so a
 * tenant subdomain, a customer domain or the preview route can never reach
 * this handler. A route handler, not a page, because a sample is a complete
 * tenant document, like `/site`'s.
 *
 * Every response, refusals included, carries `X-Robots-Tag: noindex,
 * nofollow` (SG5: "as a meta tag and as an X-Robots-Tag header"). The page
 * also carries the tenant site's own CSP (`TENANT_SITE_CSP`: no script, no
 * form action, nothing loaded from another host), since it is a tenant
 * document served on the control host's origin. A refusal is the plain 404
 * whether the flag is off, the slug is unknown, the sample failed its gate or
 * the page does not exist, so a prober learns nothing from the difference.
 */
export const runtime = "nodejs";

/**
 * Statically generated: every ready sample page is rendered at build, so the
 * fixture files are read then and never at request time, and nothing else
 * under the route exists (`dynamicParams = false`, a 404 that still carries
 * the middleware's noindex header). While the flag is off there are no
 * params at all.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams(): Array<{ slug: string; path: string[] }> {
  if (!SAMPLES_GALLERY_APPROVED) return [];
  return readySamples().flatMap((s) =>
    Object.keys(s.pages).map((p) => ({ slug: s.slug, path: p === "/" ? [] : p.slice(1).split("/") })),
  );
}

const BASE_HEADERS = {
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
} as const;

function refuse(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; path?: string[] }> },
): Promise<NextResponse> {
  if (!SAMPLES_GALLERY_APPROVED) return refuse();
  const { slug, path } = await params;
  if (!SAMPLE_SLUG.test(slug)) return refuse();
  const segments = path ?? [];
  if (!segments.every((s) => SAMPLE_SLUG.test(s))) return refuse();
  const pagePath = segments.length === 0 ? "/" : `/${segments.join("/")}`;
  const html = samplePage(slug, pagePath);
  if (html === null) return refuse();
  return new NextResponse(withSampleShareImage(html, slug, pagePath), {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": TENANT_SITE_CSP,
    },
  });
}
