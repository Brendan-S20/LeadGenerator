import { NextResponse, type NextRequest } from "next/server";
import { PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { decidePreviewAccess, refusalBody } from "@/app/_lib/preview-gate";

/**
 * Host-based multi-tenant routing. ADR-0001.
 *
 * One deployment serves the control plane, every tenant subdomain, and every
 * custom domain. The mapping from host to tenant is the highest-severity piece
 * of logic in the system: a stale or wrong mapping serves one customer's site
 * on another customer's domain. Resolution is cached, and the cache is
 * invalidated explicitly on domain change, never by TTL alone.
 *
 * Preview subdomains are additionally gated by a share token. Every response on
 * a preview host, admitted or refused, carries `X-Robots-Tag: noindex, nofollow`
 * and `Cache-Control: no-store`. The no-store matters as much as the token: a
 * shared cache holding one tenant's preview and replaying it to a visitor with
 * no token would defeat the gate without anyone editing this file.
 */

const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN ?? "app.northlight.io";
const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "northlight.site";

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/).*)"],
};

export async function middleware(req: NextRequest): Promise<NextResponse> {
  const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
  const url = req.nextUrl.clone();

  if (host === CONTROL_DOMAIN || host === "localhost") {
    url.pathname = `/control${url.pathname}`;
    return NextResponse.rewrite(url);
  }

  const slug = tenantSlugFromHost(host);
  if (slug !== null) {
    if (slug === "") return refuse(false);
    return gatedPreview(req, url, slug);
  }

  // Custom domain. Resolution happens in the route segment against the tenants
  // table; the middleware never wildcard-trusts an unknown host.
  //
  // Until that table exists there is no such thing as a resolved, published
  // tenant here, so the unresolved case is noindex as well. Anything else means
  // any host pointed at this deployment is indexable content we did not
  // publish. The agent that adds the lookup moves the indexable decision into
  // the route, which is the only place that can know the tenant is live.
  return renderTenant(req, url, null, { indexable: false });
}

/**
 * Cuts the tenant slug out of a preview host.
 *
 * Returns null when the host is not on the tenant root at all, and an empty
 * string when it is on the root but is not a single valid label. The two cases
 * are different: the first falls through to custom domain lookup, the second is
 * refused outright. `evil-northlight.site` and `a.b.northlight.site` both have
 * to miss, and the suffix match is on `.` plus the root for exactly that reason.
 */
export function tenantSlugFromHost(host: string, root: string = TENANT_ROOT): string | null {
  if (!host.endsWith(`.${root}`)) return null;
  const label = host.slice(0, -1 * (root.length + 1));
  if (!label || label.includes(".")) return "";
  return label;
}

async function gatedPreview(req: NextRequest, url: URL, slug: string): Promise<NextResponse> {
  const decision = await decidePreviewAccess({
    slug,
    pathname: url.pathname,
    query: url.searchParams,
    cookieToken: req.cookies.get(PREVIEW_COOKIE)?.value ?? null,
  });

  if (decision.kind === "refuse") return refuse(decision.clearCookie);

  if (decision.kind === "redirect") {
    // The redirect target is built from the Host header this request arrived
    // on, not from `nextUrl.origin`, which behind a proxy is not always the
    // host the visitor typed. A preview redirect that lands on a different
    // host is the same class of failure as a wrong tenant mapping. Reaching
    // here means the host already parsed as a valid tenant label, so it is
    // safe to put in a URL. Next requires an absolute Location, so a relative
    // one is not an option.
    const target = sameHostUrl(req, url, decision.location);
    const res = unpublishedHeaders(NextResponse.redirect(target, 307));
    res.cookies.set({
      name: PREVIEW_COOKIE,
      value: decision.cookieValue,
      httpOnly: true,
      sameSite: "lax",
      secure: url.protocol === "https:",
      path: "/",
      maxAge: decision.cookieMaxAge,
    });
    return res;
  }

  return renderTenant(req, url, slug, { indexable: false });
}

/** Resolves a path against the host the request actually arrived on. */
function sameHostUrl(req: NextRequest, url: URL, path: string): URL {
  const host = req.headers.get("host") ?? url.host;
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : url.protocol.replace(":", "");
  return new URL(path, `${proto}://${host}`);
}

function refuse(clearCookie: boolean): NextResponse {
  const res = unpublishedHeaders(
    new NextResponse(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    }),
  );
  if (clearCookie) res.cookies.set({ name: PREVIEW_COOKIE, value: "", path: "/", maxAge: 0 });
  return res;
}

function unpublishedHeaders(res: NextResponse): NextResponse {
  // INV-10: speculative and unpublished previews are never indexable.
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Cache-Control", "no-store, private");
  // Measured: Next replaces Vary on a rewritten response with its own router
  // list, so this survives on the refusal and the redirect and is dropped on
  // the admitted page. That is tolerable only because `no-store` is doing the
  // real work. If anyone ever relaxes the cache header, the access check moves
  // behind the cache and the token stops meaning anything.
  res.headers.set("Vary", "Cookie");
  return res;
}

function renderTenant(
  req: NextRequest,
  url: URL,
  slug: string | null,
  opts: { indexable: boolean },
): NextResponse {
  const target = new URL(url.toString());
  target.pathname = `/site${url.pathname}`;
  const host = (req.headers.get("host") ?? "").toLowerCase();

  // The renderer reads the tenant off the request, so the headers have to be
  // injected into the rewritten request and not only onto the response. Setting
  // them on the response alone makes them visible to curl and invisible to
  // `headers()` inside the Server Component, which is a quiet way to ship a
  // renderer that never learns which tenant it is.
  const forwarded = new Headers(req.headers);
  forwarded.set("x-northlight-host", host);
  if (slug) forwarded.set("x-northlight-slug", slug);
  else forwarded.delete("x-northlight-slug");

  const res = NextResponse.rewrite(target, { request: { headers: forwarded } });
  res.headers.set("x-northlight-host", host);
  if (slug) res.headers.set("x-northlight-slug", slug);
  if (!opts.indexable) unpublishedHeaders(res);
  return res;
}
