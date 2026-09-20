import { NextResponse, type NextRequest } from "next/server";

/**
 * Host-based multi-tenant routing. ADR-0001.
 *
 * One deployment serves the control plane, every tenant subdomain, and every
 * custom domain. The mapping from host to tenant is the highest-severity piece
 * of logic in the system: a stale or wrong mapping serves one customer's site
 * on another customer's domain. Resolution is cached, and the cache is
 * invalidated explicitly on domain change, never by TTL alone.
 */

const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN ?? "app.northlight.io";
const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "northlight.site";

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/webhooks).*)"],
};

export function middleware(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
  const url = req.nextUrl.clone();

  if (host === CONTROL_DOMAIN || host === "localhost") {
    url.pathname = `/control${url.pathname}`;
    return NextResponse.rewrite(url);
  }

  if (host.endsWith(`.${TENANT_ROOT}`)) {
    const slug = host.slice(0, -1 * (TENANT_ROOT.length + 1));
    if (!slug || slug.includes(".")) return new NextResponse("Not found", { status: 404 });
    return renderTenant(req, url, slug, { preview: true });
  }

  // Custom domain. Resolution happens in the route segment against the tenants
  // table; the middleware never wildcard-trusts an unknown host.
  return renderTenant(req, url, null, { preview: false });
}

function renderTenant(
  req: NextRequest,
  url: URL,
  slug: string | null,
  opts: { preview: boolean },
) {
  url.pathname = `/site${url.pathname}`;
  const res = NextResponse.rewrite(url);
  res.headers.set("x-northlight-host", (req.headers.get("host") ?? "").toLowerCase());
  if (slug) res.headers.set("x-northlight-slug", slug);

  // INV-10: speculative and unpublished previews are never indexable.
  if (opts.preview) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
