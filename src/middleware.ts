import { NextResponse, type NextRequest } from "next/server";
import { PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { decidePreviewAccess, refusalBody } from "@/app/_lib/preview-gate";
import { LEAD_PATH, PREVIEW_SURFACE, PUBLIC_SURFACE, SURFACE_HEADER } from "@/app/_lib/leads/contract";
import { isOwnDomain, normalizeRequestHost, splitWww } from "@/lib/domains/host";
import { resolveCustomDomain } from "@/lib/domains/resolve";
import { isPublicTenant } from "@/lib/domains/published";
import { OPS_HOME, OPS_RETURN_HEADER, safeOpsReturnPath } from "@/app/_lib/ops/return-path";
import { DIRECTORY_INDEXABLE, DIRECTORY_LIVE } from "@/app/_lib/directory/flag";
import { belowBase, directoryRoute, directoryUrl, isDirectoryHost, isDirectoryWwwHost, isProductPath } from "@/app/_lib/directory/host";
import { START_INTERNAL_HEADER } from "@/app/_lib/analytics/funnel";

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
 *
 * A published tenant (ADR-0034) is the one exception on its own subdomain:
 * `resolve_published_tenant` says it is live, published and paid, and it
 * serves with no token. The renderer then sets its headers: a plain
 * published page is edge-cacheable (`app/_lib/tenant-cache.ts`, issue #283),
 * and that is safe because this middleware runs before the CDN and asks the
 * SQL rule on every request, so an unpublished tenant never reaches the cached
 * copy; the cache is also purged by tenant tag on every state change.
 *
 * The two exceptions are `/_fonts/<hash>.woff2` (INV-30 B3) and
 * `/_icon/v1/<theme>-<accent>-<initials>.svg` (the tenant favicon, BACKLOG
 * 10c), which pass on every host before the gate: files whose answer depends
 * only on the path, identical for every tenant, meant to be cached. Both are
 * decided first, in `middleware` below.
 *
 * `/favicon.ico` is the product's icon (`src/app/favicon.ico`). It serves on
 * the control host only; every other host answers it with the plain refusal,
 * so a tenant's tab never shows our mark.
 */

// The bare domain is the control host and the tenant root at once (Brendan,
// 2026-09-29, docs/12). `isControlHost` runs before `tenantSlugFromHost`, and
// the apex never parses as a tenant anyway: the suffix match needs `.` plus
// the root. A blank value falls back rather than making "" a control host.
const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN?.trim().toLowerCase() || "customerready.app";
const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN?.trim().toLowerCase() || "customerready.app";

// `/_media/...` (served stock variants, INV-29 S2) is deliberately NOT
// excluded here, though it looks like a static asset path: it must pass the
// same preview gate as the pages it decorates, so it goes through
// `gatedPreview` and the same rewrite to `/site`. Excluding it would skip the
// gate; the route re-checks the cookie on its own for exactly that reason.
// The same reason keeps static file extensions OUT of this matcher: a pattern
// here applies to every host, and `/_media/<id>/640.webp` is a `.webp`. The
// `public/` pass-through is decided in code, on the control host only
// (`isControlPublicAsset`). `/_fonts` is in the matcher for the same reason
// and is decided in code on every host (`isFontFilePath`), and so is `/_icon`
// (`isIconFilePath`). `favicon.ico` is NOT excluded: it is the product's icon,
// and excluding it served our mark on every tenant host. It is decided in code
// (control host: served; any other host: refused).
// `_vercel` is excluded so Web Analytics (`/_vercel/insights/*`) reaches
// Vercel untouched. Only the root layout loads it, which tenant pages never use.
export const config = {
  matcher: ["/((?!_next/static|_next/image|api/|_vercel).*)"],
};

/**
 * Set by the middleware on a published host only: a resolved custom domain
 * (ADR-0030) or a published tenant's own subdomain (ADR-0034). The name is
 * ADR-0030's; the renderer reads it as "this request is the published site"
 * and indexes only when `PUBLIC_SITES_INDEXABLE` is also true.
 */
export const INDEXABLE_HEADER = "x-northlight-indexable";

/** The tenant-host path stock variants are served from (ADR-0020 decision 5). */

export const MEDIA_PATH_PREFIX = "/_media";

/**
 * The fixed path theme fonts are served from on every host, INV-30 B3. Equal to
 * `FONT_ROUTE` in `@/lib/design/fonts/faces` (pinned by the middleware test;
 * not imported, so the manifest stays out of the Edge bundle).
 */
export const FONT_PATH_PREFIX = "/_fonts";

/** Exactly `/_fonts/<64 lowercase hex>.woff2`, the only shape a font URL has. */
const FONT_FILE_PATH = /^\/_fonts\/[0-9a-f]{64}\.woff2$/;

function isFontPath(pathname: string): boolean {
  return pathname === FONT_PATH_PREFIX || pathname.startsWith(`${FONT_PATH_PREFIX}/`);
}

/**
 * Whether a path is a theme font file the `/_fonts/[file]` route may answer.
 * Only the shape is checked here; the route answers only a hash pinned in the
 * design manifest and 404s the rest.
 */
export function isFontFilePath(pathname: string): boolean {
  return FONT_FILE_PATH.test(pathname);
}

/**
 * The fixed path tenant favicons are served from on every host, BACKLOG 10c.
 * Equal to `FAVICON_ROUTE` in `@/lib/design/favicon` (pinned by the middleware
 * test; not imported, so the themes stay out of the Edge bundle).
 */
export const ICON_PATH_PREFIX = "/_icon";

/**
 * Exactly `/_icon/v1/<theme>-<accent>-<0 to 2 of A-Z 0-9>.svg`, the shape
 * `faviconForPath` resolves (the test pins the two patterns equal). The route
 * still 404s an unknown theme.
 */
const ICON_FILE_PATH = /^\/_icon\/v1\/([a-z]{1,24})-([a-z]{1,24})-([A-Z0-9]{0,2})\.svg$/;

function isIconPath(pathname: string): boolean {
  return pathname === ICON_PATH_PREFIX || pathname.startsWith(`${ICON_PATH_PREFIX}/`);
}

/** Whether a path is a tenant favicon the `/_icon/[...path]` route may answer. */
export function isIconFilePath(pathname: string): boolean {
  return ICON_FILE_PATH.test(pathname);
}

/** The product's own icon, `src/app/favicon.ico`. */
export const PRODUCT_ICON_PATH = "/favicon.ico";

/**
 * The product's link preview image, `src/app/opengraph-image.tsx` (issue #26).
 * It has no file extension, so `isControlPublicAsset` misses it, and the
 * rewrite into `/control` would 404 it. Passed through on the control host
 * only, exactly this path; a tenant host never reaches that branch.
 */
export const PRODUCT_OG_IMAGE_PATH = "/opengraph-image";

/** The operator console's browser paths on the control host (`/ops`, `/ops/...`). */
function isOpsPath(pathname: string): boolean {
  return pathname === "/ops" || pathname.startsWith("/ops/");
}

/**
 * A sample site's page on the control host, `/samples/<slug>[/...]`: noindex
 * by header here as a floor under the route's own header and meta (docs/03
 * INV-10, sprint kk, SG5). The gallery, `/samples` itself, may be indexed.
 */
export function isSamplePagePath(pathname: string): boolean {
  return pathname.startsWith("/samples/") && pathname.length > "/samples/".length;
}

/**
 * Issue #556: the signed-in area on the control host, `/account` and below.
 * noindex by header, so the page is never indexed from a link even though
 * robots.txt also disallows it. Not `/accounts` or any other lookalike.
 */
export function isAccountPath(pathname: string): boolean {
  return pathname === "/account" || pathname.startsWith("/account/");
}

/**
 * The quote form's endpoint (ADR-0028 decision 3). On a tenant host it goes
 * through the same gate and rewrite as the pages; on the control host it is
 * refused, like `/_media`.
 */
function isLeadPath(pathname: string): boolean {
  return pathname === LEAD_PATH || pathname.startsWith(`${LEAD_PATH}/`);
}

/** The cart's endpoint (issue #176): tenant hosts only, behind the same gate as the pages. Equal to `CART_PATH`. */
export const CART_POST_PATH = "/_cart";

function isCartPath(pathname: string): boolean {
  return pathname === CART_POST_PATH || pathname.startsWith(`${CART_POST_PATH}/`);
}

/** The checkout's endpoint (issue #177): tenant hosts only, behind the same gate as the pages. Equal to `CHECKOUT_PATH`. */
export const CHECKOUT_POST_PATH = "/_checkout";

function isCheckoutPath(pathname: string): boolean {
  return pathname === CHECKOUT_POST_PATH || pathname.startsWith(`${CHECKOUT_POST_PATH}/`);
}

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

/**
 * Issue #274: `/` and `/start` are static pages, so they read no query. The
 * `?sent=1` confirmation each one redirects to is a separate page, reached only
 * by this rewrite. `/_v/...` is that private folder (`app/control/%5Fv`): a
 * browser asking for it directly is refused, so a variant is never a public URL.
 */
export const VARIANT_PATH_PREFIX = "/_v";

/** The `?sent=1` confirmation variant's path for a control-host request, or null for any other request. */
export function sentVariantPath(pathname: string, search: URLSearchParams): string | null {
  if (search.get("sent") !== "1") return null;
  if (pathname === "/") return `${VARIANT_PATH_PREFIX}/home-sent`;
  if (pathname === "/start") return `${VARIANT_PATH_PREFIX}/start-sent`;
  return null;
}

function isVariantPath(pathname: string): boolean {
  return pathname === VARIANT_PATH_PREFIX || pathname.startsWith(`${VARIANT_PATH_PREFIX}/`);
}

export async function middleware(req: NextRequest): Promise<NextResponse> {
  const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
  const url = req.nextUrl.clone();

  // `www.<root>` is never a tenant named www. Vercel redirects it to the apex
  // (docs/12); this is the same answer behind that redirect, in case the
  // domain setting is ever dropped or mistyped. Decided first, before
  // fonts, icons and the control host, so www answers nothing but this, and
  // so a CONTROL_DOMAIN set to the www host still cannot make it serve.
  if (isWwwRootHost(host)) return wwwRedirect(url);

  // INV-30 B3: theme fonts serve from the page's own origin on every host, the
  // control host, a tenant preview host and a custom domain alike, so this
  // runs before the host is even classified and before the preview gate. The
  // files are public OFL fonts and the path names no tenant, so there is no
  // token to ask for and nothing to reveal. A font file passes through
  // untouched to `src/app/%5Ffonts/[file]/route.ts` (no rewrite, no tenant
  // header, none of the preview's no-store, which would defeat the immutable
  // cache). Anything else under `/_fonts` is the plain refusal, so the prefix
  // can never be walked into the renderer or the control plane.
  if (isFontPath(url.pathname)) {
    return isFontFilePath(url.pathname) ? NextResponse.next() : refuse(false);
  }

  // BACKLOG 10c: the tenant favicon, the same posture as a font file. Its
  // answer depends only on the path (a theme id, an accent id and initials the
  // page itself names), so it passes untouched on every host before the gate
  // to `src/app/%5Ficon/[...path]/route.ts`, and anything else under `/_icon`
  // is the plain refusal.
  if (isIconPath(url.pathname)) {
    return isIconFilePath(url.pathname) ? NextResponse.next() : refuse(false);
  }

  // Issue #125: the directory's own domain. While `DIRECTORY_LIVE` is false it
  // falls through and is refused below like any unknown host; `isOwnDomain`
  // keeps it from ever being looked up as a customer's domain.
  if (DIRECTORY_LIVE && (isDirectoryHost(host) || isDirectoryWwwHost(host))) {
    return withControlSecurityHeaders(directoryHost(req, url, host));
  }

  if (isControlHost(host)) return withControlSecurityHeaders(controlHost(req, url, host));

  return tenantOrDomain(req, url, host);
}

/**
 * Issue #57: every control-host response this middleware answers carries
 * `X-Content-Type-Options: nosniff` and a `strict-origin-when-cross-origin`
 * referrer policy, and none may be framed: `frame-ancestors 'none'` and
 * `X-Frame-Options: DENY`, so a sign-in, checkout or ops page can never sit
 * in another site's frame. The issue names /account, /checkout, /claim,
 * /confirm and /ops at least; no control page has a reason to be framed, so
 * the rule covers them all. Set here because `next.config.ts` headers match
 * before the `/control` rewrite (see its comment). No script CSP yet: Vercel
 * Analytics and the Stripe redirects need checking first. Tenant hosts are
 * out of scope. `/api`, `/_next/static` and `/_vercel` sit outside this
 * middleware's matcher, so Vercel Analytics' script is untouched.
 */
export const CONTROL_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
});

export function withControlSecurityHeaders(res: NextResponse): NextResponse {
  for (const [name, value] of Object.entries(CONTROL_SECURITY_HEADERS)) res.headers.set(name, value);
  return res;
}

/** A 308 to a fixed address of ours: only the query is the visitor's. */
function movedTo(address: string, search: string): NextResponse {
  const target = new URL(address);
  target.search = search;
  return NextResponse.redirect(target, 308);
}

/**
 * Issue #125: the directory on its own domain, reached only while
 * `DIRECTORY_LIVE` is true. It answers GET and HEAD for the directory's pages
 * and nothing else of ours: no /account, /ops, /checkout, /claim or tenant
 * page can be reached here, because every admitted path is rewritten under
 * `/control/pros`. www and the `/pros` form each redirect to the one address.
 */
function directoryHost(req: NextRequest, url: URL, host: string): NextResponse {
  if (req.method !== "GET" && req.method !== "HEAD") return refuse(false);
  if (url.pathname === PRODUCT_ICON_PATH) return NextResponse.next();
  if (isProductPath(url.pathname)) return movedTo(`https://${CONTROL_DOMAIN}${url.pathname}`, "");
  const below = belowBase(url.pathname);
  const route = directoryRoute(below ?? url.pathname);
  if (route === null) return refuse(false);
  if (below !== null || isDirectoryWwwHost(host)) return movedTo(directoryUrl(route), url.search);
  url.pathname = `/control${route}`;
  const res = NextResponse.rewrite(url);
  if (!DIRECTORY_INDEXABLE) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/**
 * Issue #900: the claim page is `no-referrer` (its address holds the share
 * token), so a browser posting its form without script sends `Origin: null`,
 * which Next's action handler cannot parse: a 500. `Sec-Fetch-Site` is set by
 * the browser and no page can forge it, so `same-origin` there says where the
 * post came from. Anything else keeps its `null` and is not repaired.
 */
function isOwnClaimFormPost(req: NextRequest, pathname: string): boolean {
  return (
    req.method === "POST" &&
    /^\/claim\/[^/]+$/.test(pathname) &&
    req.headers.get("origin") === "null" &&
    req.headers.get("sec-fetch-site") === "same-origin"
  );
}

function controlHost(req: NextRequest, url: URL, host: string): NextResponse {
  // Stock bytes serve on a tenant host only, behind that tenant's gate.
  // Refused here by construction, not by the absence of a control route.
  if (isMediaPath(url.pathname)) return refuse(false);
  // The quote form posts to its own tenant host only (ADR-0028, LF6).
  if (isLeadPath(url.pathname)) return refuse(false);
  // Issue #176: the cart posts to its own tenant host only.
  if (isCartPath(url.pathname)) return refuse(false);
  // Issue #177: so does the checkout.
  if (isCheckoutPath(url.pathname)) return refuse(false);
  if (isControlPublicAsset(url.pathname) || url.pathname === PRODUCT_OG_IMAGE_PATH) {
    // A `public/` file (the logo, the marketing shots, icons), or the share
    // image: served as it is. Control host only; a tenant host never reaches
    // this branch, so its pages and its `/_media` stay behind the preview gate.
    const res = NextResponse.next();
    if (isVercelDeploymentHost(host)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }
  if (isVariantPath(url.pathname)) return refuse(false);
  // Issue #125: a live directory has one address, its own domain. Deployment
  // hosts and localhost keep serving `/pros`, which is how it is previewed.
  if (DIRECTORY_LIVE && host === CONTROL_DOMAIN) {
    const below = belowBase(url.pathname);
    const route = below === null ? null : directoryRoute(below);
    if (route !== null) return movedTo(directoryUrl(route), url.search);
  }
  const startInternal = isStartInternalPost(req, url);
  const claimFormPost = isOwnClaimFormPost(req, url.pathname);
  const variant = sentVariantPath(url.pathname, url.searchParams);
  if (variant !== null) url.pathname = variant;
  const ops = isOpsPath(url.pathname);
  const samplePage = isSamplePagePath(url.pathname);
  const account = isAccountPath(url.pathname);
  const opsReturn = ops ? opsReturnFor(req, url) : null;
  url.pathname = `/control${url.pathname}`;
  let requestHeaders = ops ? opsRequestHeaders(req, opsReturn) : null;
  // Issue #305: only this middleware sets the internal-test header; a client's own copy never passes.
  if (startInternal || req.headers.has(START_INTERNAL_HEADER)) {
    requestHeaders ??= new Headers(req.headers);
    requestHeaders.delete(START_INTERNAL_HEADER);
    if (startInternal) requestHeaders.set(START_INTERNAL_HEADER, "1");
  }
  if (claimFormPost) {
    requestHeaders ??= new Headers(req.headers);
    // The host Next compares the origin against.
    requestHeaders.set("origin", `https://${req.headers.get("x-forwarded-host") ?? req.headers.get("host")}`);
  }
  const res = requestHeaders ? NextResponse.rewrite(url, { request: { headers: requestHeaders } }) : NextResponse.rewrite(url);
  // The deployment address is a viewing convenience, never the canonical
  // home. Once a product domain exists this address would duplicate it in
  // search, and nothing served on a vercel.app host is ever meant to be
  // indexed. CONTROL_DOMAIN and localhost carry no such header.
  if (isVercelDeploymentHost(host)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  // ADR-0008 decision 4 parity for the operator console (compliance F4,
  // 2026-09-22): noindex and no-store ride every /ops response, admitted or
  // refused. Set here, on the browser path and the control host only,
  // because `next.config.ts` headers match the path before this rewrite and
  // on every host, so the `/control/ops` rule that used to live there never
  // matched anything (security review 2026-09-28, L2). Each ops route
  // handler still sets both itself; this is the floor under the pages.
  if (ops) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    res.headers.set("Cache-Control", "no-store, private");
  }
  if (samplePage || account) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/**
 * Issue #305: a POST to `/start?internal=1` is an internal test. With
 * JavaScript off the form posts to the page's own address, query included, and
 * `START_MARKS_SCRIPT` never runs, so the mark is read here from the address.
 */
export function isStartInternalPost(req: NextRequest, url: URL): boolean {
  return req.method === "POST" && url.pathname === "/start" && url.searchParams.get("internal") === "1";
}

/**
 * Issue #195: the page a signed-out GET of `/ops/...` asked for, handed to
 * `requireOperator` in `OPS_RETURN_HEADER` so its sign-in screen can link to
 * `/ops/enter` carrying it. GET and HEAD only: every other method gets no
 * header, so a signed-out POST to a page path keeps today's 404. A path that
 * is not a safe return path (with or without its query) returns to `/ops`.
 */
function opsReturnFor(req: NextRequest, url: URL): string | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  return safeOpsReturnPath(`${url.pathname}${url.search}`) ?? safeOpsReturnPath(url.pathname) ?? OPS_HOME;
}

/** The request headers for an `/ops` rewrite: any client-sent return header dropped, ours set when there is one. */
function opsRequestHeaders(req: NextRequest, opsReturn: string | null): Headers {
  const headers = new Headers(req.headers);
  headers.delete(OPS_RETURN_HEADER);
  if (opsReturn !== null) headers.set(OPS_RETURN_HEADER, opsReturn);
  return headers;
}

async function tenantOrDomain(req: NextRequest, url: URL, host: string): Promise<NextResponse> {
  // Not the control host: the product's icon is not this site's icon. A
  // tenant page names its own in a <link rel="icon">, which browsers use in
  // preference to /favicon.ico; a browser that asks here anyway gets the plain
  // 404 rather than our mark in the tenant's tab. Not a redirect to the
  // tenant's /_icon path: the middleware does not know a tenant's theme,
  // accent or initials without reading its record, and would have to answer
  // before the gate to be useful to a tab.
  if (url.pathname === PRODUCT_ICON_PATH) return refuse(false);

  const slug = tenantSlugFromHost(host);
  if (slug !== null) {
    if (slug === "") return refuse(false);
    // ADR-0034: a published tenant serves here with no share token. The one
    // SQL rule `resolve_published_tenant` (0032) decides; a yes is never
    // cached, so an unpublish takes effect on the next request. Every other
    // answer, files mode, an error or a timeout falls through to the gate
    // below, which is exactly what an unpublished tenant always got.
    // The owner's review link (`?view=publish`) takes the token gate even on a
    // live tenant: it shows the version waiting to be published.
    if (url.searchParams.get("view") !== "publish" && (await isPublicTenant(slug))) return renderTenant(req, url, slug, { published: true });
    return gatedPreview(req, url, slug);
  }

  // Custom domain (ADR-0030). The host is normalized, our own domains are
  // refused, and the one SQL function `resolve_custom_domain` decides whether
  // a verified, live, published and paid tenant owns it. Any other answer,
  // and any lookup error or timeout, is the same 404, noindex and no-store the
  // preview gate uses: an unknown host pointed at this deployment never gets
  // a 200 we did not publish.
  return customDomain(req, url, host);
}

async function customDomain(req: NextRequest, url: URL, rawHost: string): Promise<NextResponse> {
  const host = normalizeRequestHost(rawHost);
  if (host === null || isOwnDomain(host)) return refuse(false);
  const { apex, www } = splitWww(host);
  const slug = await resolveCustomDomain(apex);
  if (slug === null) return refuse(false);
  if (www) {
    // Apex is canonical. The target host is the apex that just resolved from
    // the stored domain, never the Host header as sent, and the path is
    // assigned to a URL built on it, so `//evil` stays a path.
    const target = new URL(`https://${apex}`);
    target.pathname = url.pathname;
    target.search = url.search;
    return NextResponse.redirect(target, 308);
  }
  return renderTenant(req, url, slug, { published: true });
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
 * Whether the host is `www.<tenant root>`. It would otherwise parse as the
 * tenant slug `www`, which no tenant may be served under.
 */
export function isWwwRootHost(host: string, root: string = TENANT_ROOT): boolean {
  return host === `www.${root}`;
}

/**
 * `www.<root>` answered from the middleware. When the apex is the control
 * host (production, docs/12), a 308 to the same path and query on
 * `https://<root>`: the target host is the configured root, never the Host
 * header, and the path is assigned to a URL built on that root, so `//evil`
 * stays a path. When the apex is not ours to serve, the plain refusal. Either
 * way nothing is rewritten, no tenant header is set, and no cookie is written.
 */
function wwwRedirect(url: URL): NextResponse {
  if (!isControlHost(TENANT_ROOT)) return refuse(false);
  const target = new URL(`https://${TENANT_ROOT}`);
  target.pathname = url.pathname;
  target.search = url.search;
  return NextResponse.redirect(target, 308);
}

/**
 * Cuts the tenant slug out of a preview host.
 *
 * Returns null when the host is not on the tenant root at all, and an empty
 * string when it is on the root but is not a single valid label. The two cases
 * are different: the first falls through to custom domain handling (today a
 * 404, since no lookup exists yet), the second is refused outright. `evil-customerready.app` and `a.b.customerready.app` both have
 * to miss, and the suffix match is on `.` plus the root for exactly that reason.
 * The apex itself (`customerready.app`) is null: it is the control host in
 * production, decided by `isControlHost` before this is ever asked, and it
 * could never be a tenant here in any case. `www.<root>` is "".
 */
export function tenantSlugFromHost(host: string, root: string = TENANT_ROOT): string | null {
  if (!host.endsWith(`.${root}`)) return null;
  const label = host.slice(0, -1 * (root.length + 1));
  // `www` is on the root but is never a tenant (see `isWwwRootHost`): refused
  // here too, for any caller that asks this before the middleware's redirect.
  if (!label || label.includes(".") || label === "www") return "";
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
    // Security review 2026-09-28, L4: the Location is a path on this host or
    // nothing. `//evil.example/` and `/\evil.example/` both parse as another
    // host, so a Location that does not start with exactly one `/` followed by
    // something other than `/` or `\` is refused, and so is any target whose
    // origin is not the one this request arrived on. The cookie is not set.
    if (!isSameHostPath(decision.location)) return refuse(false);
    const target = sameHostUrl(req, url, decision.location);
    if (target === null) return refuse(false);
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

  return renderTenant(req, url, slug, { published: false });
}

/**
 * A root-relative path that stays on this host: one `/`, then anything but a
 * second `/` or a `\` (which URL parsing treats as `/`), and no control
 * character. A bare `/` counts; an empty string, a scheme, `//host` and
 * `/\host` do not.
 */
export function isSameHostPath(location: string): boolean {
  return /^\/(?![/\\])/.test(location) && !/[\u0000-\u001f]/.test(location);
}

/**
 * Resolves a path against the host the request actually arrived on, or null
 * when the result would leave that origin. `isSameHostPath` is checked first;
 * this is the second lock, on the parsed result rather than the string.
 */
function sameHostUrl(req: NextRequest, url: URL, path: string): URL | null {
  const host = req.headers.get("host") ?? url.host;
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : url.protocol.replace(":", "");
  const base = new URL(`${proto}://${host}`);
  const target = new URL(path, base);
  return target.origin === base.origin ? target : null;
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

/**
 * The rewrite to the renderer. `published` is true only on the two branches
 * whose SQL rule said so: a resolved custom domain (ADR-0030) and a
 * published tenant's own subdomain (ADR-0034). Only then does the renderer
 * serve the publish render (no preview banner) and decide robots from
 * `PUBLIC_SITES_INDEXABLE`; every other response carries the preview's
 * noindex and no-store from here.
 */
function renderTenant(
  req: NextRequest,
  url: URL,
  slug: string,
  opts: { published: boolean },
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
  // ADR-0028 decision 2, LF5, and LL2-S2's public-serving branch: which
  // surface this is, for the quote form. "public" only on the two branches
  // whose SQL rule said the tenant is published; "preview" everywhere else.
  // This does not turn any form on: `leadFormState` checks the code constant
  // LEAD_CAPTURE_LIVE (LL2-S1) before it reads the surface, then the paid,
  // live and published rows, so flipping that constant stays ADR-0028's own
  // reviewed step with LF1 to LF10 (ADR-0034 decision 7, as amended). `set`
  // replaces any value a visitor sent (`inert-today.test.ts` pins both).
  forwarded.set(SURFACE_HEADER, opts.published ? PUBLIC_SURFACE : PREVIEW_SURFACE);
  // ADR-0030 and ADR-0034: the published flag, set only on a branch whose
  // SQL rule answered. `set` and `delete` replace any value a visitor sent.
  if (opts.published) forwarded.set(INDEXABLE_HEADER, "1");
  else forwarded.delete(INDEXABLE_HEADER);

  const res = NextResponse.rewrite(target, { request: { headers: forwarded } });
  res.headers.set("x-northlight-host", host);
  res.headers.set("x-northlight-slug", slug);
  if (!opts.published) unpublishedHeaders(res);
  return res;
}
