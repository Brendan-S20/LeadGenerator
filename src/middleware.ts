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

const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN ?? "app.customerready.app";
const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

// `/_media/...` (served stock variants, INV-29 S2) is deliberately NOT
// excluded here, though it looks like a static asset path: it must pass the
// same preview gate as the pages it decorates, so it goes through
// `gatedPreview` and the same rewrite to `/site`. Excluding it would skip the
// gate; the route re-checks the cookie on its own for exactly that reason.
// The same reason keeps static file extensions OUT of this matcher: a pattern
// here applies to every host, and `/_media/<id>/640.webp` is a `.webp`. The
// `public/` pass-through is decided in code, on the control host only
// (`isControlPublicAsset`).
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/).*)"],
};

/** The tenant-host path stock variants are served from (ADR-0020 decision 5). */
export const MEDIA_PATH_PREFIX = "/_media";

function isMediaPath(pathname: string): boolean {
  return pathname === MEDIA_PATH_PREFIX || pathname.startsWith(`${MEDIA_PATH_PREFIX}/`);
}

/** The file extensions a control-host `public/` asset may carry. */
const STATIC_ASSET_EXTENSION = /\.(?:png|jpe?g|webp|avif|svg|ico|gif|txt|xml|woff2?)$/i;

/**
 * The top-level directories of `public/` that hold product assets. A new one
 * is added here, and `middleware.test.ts` reads `public/` and fails until it is,
 * so a new asset folder never quietly 404s.
 */
export const PUBLIC_ASSET_DIRS: readonly string[] = ["brand", "marketing"];

/** A plain file or directory name: no encoding, no dot segment. */
const PLAIN_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/**
 * Whether a control-host path is a `public/` file that must serve as it is,
 * not be rewritten into `/control` (where it would 404). Two conditions, both
 * needed:
 *
 *   1. a static asset extension; and
 *   2. a `public/` location: one root-level file (`/robots.txt`), or a file
 *      under a directory in `PUBLIC_ASSET_DIRS` (`/brand/customerready-logo.webp`),
 *      every segment a plain name.
 *
 * An extension alone is not enough, for two reasons. The operator's site-media
 * route (`/ops/prospects/<slug>/site-media/<id>/640.webp`) is a control route
 * whose last segment carries an extension, and it must still be rewritten to
 * `/control` to be reached at all, behind its own operator gate. And a path the
 * middleware does not rewrite reaches the app root as it is, so `/site/x.png`
 * passed through here would put the tenant renderer on the control host
 * without the preview gate. Neither is a `public/` location, so both are still
 * rewritten. `/_media` never passes: it is refused before this is asked.
 */
export function isControlPublicAsset(pathname: string): boolean {
  if (!STATIC_ASSET_EXTENSION.test(pathname) || isMediaPath(pathname)) return false;
  const segments = pathname.slice(1).split("/");
  if (!segments.every((s) => PLAIN_SEGMENT.test(s))) return false;
  if (segments.length === 1) return true;
  return segments.length >= 2 && PUBLIC_ASSET_DIRS.includes(segments[0] as string);
}

export async function middleware(req: NextRequest): Promise<NextResponse> {
  const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
  const url = req.nextUrl.clone();

  if (isControlHost(host)) {
    // Stock bytes serve on a tenant host only, behind that tenant's gate.
    // Refused here by construction, not by the absence of a control route.
    if (isMediaPath(url.pathname)) return refuse(false);
    if (isControlPublicAsset(url.pathname)) {
      // A `public/` file (the logo, the marketing shots, icons): served as it
      // is. Control host only; a tenant host never reaches this branch, so its
      // pages and its `/_media` stay behind the preview gate.
      const res = NextResponse.next();
      if (isVercelDeploymentHost(host)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
      return res;
    }
    url.pathname = `/control${url.pathname}`;
    const res = NextResponse.rewrite(url);
    // The deployment address is a viewing convenience, never the canonical
    // home. Once a product domain exists this address would duplicate it in
    // search, and nothing served on a vercel.app host is ever meant to be
    // indexed. CONTROL_DOMAIN and localhost carry no such header.
    if (isVercelDeploymentHost(host)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }

  const slug = tenantSlugFromHost(host);
  if (slug !== null) {
    if (slug === "") return refuse(false);
    return gatedPreview(req, url, slug);
  }

  // Custom domain. Resolution will happen against the tenants table; the
  // middleware never wildcard-trusts an unknown host.
  //
  // That table does not exist yet (ADR-0001's stated Phase 1 gap), so there is
  // no such thing as a resolved, published tenant here, and an unknown host is
  // refused with the same 404, noindex and no-store the preview gate uses.
  // Failing closed is the point: any host pointed at this deployment would
  // otherwise get a 200 we did not publish. When the lookup ships, this is
  // where a resolved, published tenant becomes servable and indexable, and the
  // indexable decision moves to the one place that can know the tenant is
  // live. An unresolved host stays 404.
  return refuse(false);
}

/**
 * Hosts that serve the control plane: the configured control domain,
 * localhost, and any `*.vercel.app` host.
 *
 * A `vercel.app` host is a Vercel deployment URL for this project and nothing
 * else. No customer custom domain can ever be one, because nobody but Vercel
 * issues names under that suffix, so treating it as ours cannot hand one
 * customer's traffic to another. The product domains do not exist yet, and
 * until they do the deployment URL is how Brendan views the front house. This
 * stands after custom domains ship, for the same reason localhost does. The
 * suffix match is on `.` plus `vercel.app`, so a lookalike registrable domain
 * such as `evilvercel.app` misses, same discipline as the tenant root.
 */
export function isControlHost(host: string): boolean {
  return host === CONTROL_DOMAIN || host === "localhost" || isVercelDeploymentHost(host);
}

function isVercelDeploymentHost(host: string): boolean {
  return host.endsWith(".vercel.app");
}

/**
 * Cuts the tenant slug out of a preview host.
 *
 * Returns null when the host is not on the tenant root at all, and an empty
 * string when it is on the root but is not a single valid label. The two cases
 * are different: the first falls through to custom domain handling (today a
 * 404, since no lookup exists yet), the second is refused outright. `evil-customerready.app` and `a.b.customerready.app` both have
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
  slug: string,
  opts: { indexable: boolean },
): NextResponse {
  const target = new URL(url.toString());
  target.pathname = `/site${url.pathname}`;
  const host = (req.headers.get("host") ?? "").toLowerCase();

  // The renderer reads the tenant off the request, so the headers have to be
  // injected into the rewritten request and not only onto the response. Setting
  // them on the response alone makes them visible to curl and invisible to
  // `headers()` inside the Server Component, which is a quiet way to ship a
  // renderer that never learns which tenant it is. `set` replaces any tenant
  // header the visitor sent, so a client cannot name its own tenant.
  const forwarded = new Headers(req.headers);
  forwarded.set("x-northlight-host", host);
  forwarded.set("x-northlight-slug", slug);

  const res = NextResponse.rewrite(target, { request: { headers: forwarded } });
  res.headers.set("x-northlight-host", host);
  res.headers.set("x-northlight-slug", slug);
  if (!opts.indexable) unpublishedHeaders(res);
  return res;
}
