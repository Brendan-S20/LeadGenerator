import { NextResponse, type NextRequest } from "next/server";
import { withClaimToken } from "@/app/_lib/accounts/claim-access";
import { refusalBody } from "@/app/_lib/preview-gate";
import { PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { requestSite } from "@/app/_lib/sites/generate";
import { pageNotFoundHtml, pendingPageHtml, retryLaterPageHtml } from "@/app/_lib/sites/pages";
import { defaultEligibilityDeps, surfaceOf } from "@/app/_lib/leads/eligibility";
import { serveWithLeadForm } from "@/app/_lib/leads/live-form";
import { SHOP_FORM_CSP, TENANT_SITE_CSP } from "../csp";
import { INDEXABLE_HEADER } from "@/middleware";
import { loadSubscription } from "@/app/_lib/billing/store";
import { readPublishable, withRobotsMeta } from "@/app/_lib/publish/pages";
import { PUBLISH_VIEW_PARAM, PUBLISH_VIEW_VALUE } from "@/app/_lib/publish/review";
import { publishStore } from "@/app/_lib/publish/store";
import { servesAsOutreach } from "@/app/_lib/publish/outreach";
import { withOutreachNotice } from "@/app/_lib/publish/outreach-notice";
import { customDomainStillServes } from "@/app/_lib/domains/serving";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";
import { tenantLegalKindOf } from "@/app/_lib/legal/tenant";
import { defaultTenantLegalDeps, tenantLegalDocument } from "@/app/_lib/legal/tenant-page";
import { textingProgramOn } from "@/lib/compliance/texting";
import { LEGAL_LINKS_HTML, LEGAL_LINKS_WITH_TERMS_HTML } from "@/lib/render/html";
import { serveWithOfferBanner } from "@/app/_lib/site-offers/banner";
import { serveWithOwnerGallery } from "@/app/_lib/owner-gallery/serve";
import { landingDocument, LANDING_PAGES_INDEXABLE } from "@/app/_lib/command-service/landing";
import { serveWithTrackingNumber } from "@/app/_lib/call-tracking/site";
import { CART_COOKIE, CART_PAGE_PATH } from "@/app/_lib/shop/cart";
import { serveShopPage, serveWithShop, shopSitemap } from "@/app/_lib/shop/storefront-serve";
import { canonicalOrigin, tenantSitemapXml } from "@/app/_lib/shop/storefront";
import { blogSitemapPaths, serveBlogPage, serveWithBlog } from "@/app/_lib/blog/serve";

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
      // `<meta name="robots">` tag. INV-10. `indexable` is true only for a
      // published page (the middleware's published flag, which only its
      // SQL-resolved branches set) while `PUBLIC_SITES_INDEXABLE` is on
      // (ADR-0034). Every preview, error and pending page is noindex.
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

  const segments = (await params).path ?? [];
  const activePath = `/${segments.join("/")}`;

  // ADR-0030 and ADR-0034: the middleware sets this on a published host only
  // (a resolved custom domain, a published subdomain) and replaces or removes
  // any value a visitor sent.
  if (req.headers.get(INDEXABLE_HEADER) === "1") return servePublished(req, slug, activePath);

  // The owner's review (ADR-0034 decision 3): on the preview host, behind the
  // share token the middleware already verified, `?view=publish` shows a page
  // as it will publish. Only for a tenant on an active plan, so an unsold
  // prospect's preview always carries its banner.
  if (req.nextUrl.searchParams.get(PUBLISH_VIEW_PARAM) === PUBLISH_VIEW_VALUE && (await onActivePlan(slug))) {
    return servePublishView(req, slug, activePath);
  }

  const outcome = await requestSite(slug);

  if (outcome.status === "not_found") return htmlResponse(refusalBody(), 404);
  if (outcome.status === "pending") return htmlResponse(pendingPageHtml(), 200);
  if (outcome.status === "failed") return htmlResponse(retryLaterPageHtml(), 503);

  const legal = await legalPage(req, slug, activePath, outcome.pages["/"]);
  if (legal !== undefined) return legal;
  const shop = await shopPageResponse(req, slug, activePath, outcome.pages["/"]);
  if (shop !== undefined) return shop;
  const blog = await blogPageResponse(slug, activePath, outcome.pages["/"]);
  if (blog !== undefined) return blog;
  // Issue #70: an ad landing page is built per request beside the stored pages (`landingDocument`).
  const html = outcome.pages[activePath] ?? (await landingDocument(slug, activePath, "preview")) ?? undefined;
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
  // Issue #67: the owner's offer banner, added per response and never stored.
  // Issue #66: the owner's before and after gallery, the same way (ADR-0040).
  // Issue #11: a Command tenant's tracking number in place of the owner's, per response and never stored.
  const tracked = await serveWithTrackingNumber(served.html, slug);
  // Issue #176: with the shop on, the Shop link in the menu and the featured products, per response.
  // Issue #180: with posts showing, the Blog link in the menu, per response.
  return htmlResponse(await serveWithOfferBanner(await serveWithBlog(await serveWithShop(await serveWithOwnerGallery(withTermsLink(tracked, slug), slug), slug), slug), slug), 200, {
    csp: served.csp,
    cacheControl: served.cacheControl,
  });
}

/** Issue #74: the footer's Terms link, for a tenant whose texting program is on (`/terms` serves only then). */
function withTermsLink(html: string, slug: string): string {
  return textingProgramOn(slug) ? html.split(LEGAL_LINKS_HTML).join(LEGAL_LINKS_WITH_TERMS_HTML) : html;
}

async function onActivePlan(slug: string): Promise<boolean> {
  try {
    return (await loadSubscription(slug)).state === "active";
  } catch {
    return false;
  }
}

/**
 * A published page: the publish render (`readPublishable`), only while the
 * served version is the one the last publish put live. A regenerate or photo
 * promote after publish changes the version; the public host then answers
 * the retry page until the owner reviews and it publishes again, so nothing
 * the publish gate did not pass is ever public. Never cached (`no-store`), so
 * an unpublish or a withdrawal is never outlived.
 */
async function servePublished(req: NextRequest, slug: string, activePath: string): Promise<NextResponse> {
  // Second lock: the tenant's own status, beside the middleware's SQL rule.
  // A store error here or in the domain check answers the retry page.
  let liveRef: string | null;
  try {
    const store = publishStore();
    if ((await store.state(slug)).status !== "live") return htmlResponse(refusalBody(), 404);
    // On a custom domain, also the domain row: still this host's and still
    // verified, whatever the middleware cached (ADR-0035).
    const host = req.headers.get("x-northlight-host") ?? req.headers.get("host");
    if ((await customDomainStillServes(slug, host)) !== "serve") return htmlResponse(refusalBody(), 404);
    liveRef = (await store.latestEvent(slug, "publish"))?.siteRef ?? null;
  } catch {
    return htmlResponse(retryLaterPageHtml(), 503);
  }
  const read = await readPublishable(slug);
  if (!read.ok) return htmlResponse(refusalBody(), 404);
  if (liveRef !== read.site.ref) return htmlResponse(retryLaterPageHtml(), 503);
  const legal = await legalPage(req, slug, activePath, read.site.pages["/"], PUBLIC_SITES_INDEXABLE);
  if (legal !== undefined) return legal;
  const shop = await shopPageResponse(req, slug, activePath, read.site.pages["/"], PUBLIC_SITES_INDEXABLE);
  if (shop !== undefined) return shop;
  // Issue #180 through issue #41's shape (#185): a blog page takes this site's
  // index answer, the outreach notice of a prospect site, and the canonical
  // origin, exactly as #185 passes them to the shop. When #185 lands, its
  // `approved`, `notice` and `canonical.origin` replace these three.
  const outreachNotice = await outreachDecorator(slug, read.site.record.facts.displayName);
  const blog = await blogPageResponse(slug, activePath, read.site.pages["/"], PUBLIC_SITES_INDEXABLE, outreachNotice, canonicalOrigin(read.site.pages["/"] ?? "") ?? undefined);
  if (blog !== undefined) return blog;
  // Issue #176 review: the shop sitemap only for an indexable site, decided by
  // the same answer its pages get. A noindex site keeps today's 404.
  if (activePath === "/sitemap.xml") {
    const sitemap = await sitemapResponse(slug, read.site.pages, PUBLIC_SITES_INDEXABLE);
    if (sitemap !== undefined) return sitemap;
  }
  // Issue #70: a landing page is noindex whatever PUBLIC_SITES_INDEXABLE says, while LANDING_PAGES_INDEXABLE is false.
  const landing = read.site.pages[activePath] === undefined ? await landingDocument(slug, activePath, "publish") : null;
  const page = read.site.pages[activePath] ?? landing ?? undefined;
  if (page === undefined) return htmlResponse(pageNotFoundHtml(), 404);
  const served = await serveWithLeadForm(page, slug, defaultEligibilityDeps(surfaceOf(req.headers)));
  const indexable = PUBLIC_SITES_INDEXABLE && (landing === null || LANDING_PAGES_INDEXABLE);
  // Issue #98: an outreach site (published before the business bought it)
  // carries the take-down notice on every page, added here and never stored.
  const noticed = (await servesAsOutreach(slug)) ? withOutreachNotice(served.html, read.site.record.facts.displayName, slug) : served.html;
  const html = await serveWithOfferBanner(await serveWithBlog(await serveWithShop(await serveWithOwnerGallery(withTermsLink(await serveWithTrackingNumber(noticed, slug), slug), slug), slug), slug), slug);
  return htmlResponse(withRobotsMeta(html, indexable), 200, { csp: served.csp, cacheControl: served.cacheControl }, indexable);
}

/** The owner's review of one page as it will publish: the same bytes, on the preview host, never indexable. */
async function servePublishView(req: NextRequest, slug: string, activePath: string): Promise<NextResponse> {
  const read = await readPublishable(slug);
  if (!read.ok) return htmlResponse(retryLaterPageHtml(), 503);
  const legal = await legalPage(req, slug, activePath, read.site.pages["/"], false);
  if (legal !== undefined) return legal;
  const shop = await shopPageResponse(req, slug, activePath, read.site.pages["/"], false);
  if (shop !== undefined) return shop;
  const blog = await blogPageResponse(slug, activePath, read.site.pages["/"], false);
  if (blog !== undefined) return blog;
  const page = read.site.pages[activePath] ?? (await landingDocument(slug, activePath, "publish")) ?? undefined;
  if (page === undefined) return htmlResponse(pageNotFoundHtml(), 404);
  const served = await serveWithLeadForm(page, slug, defaultEligibilityDeps(surfaceOf(req.headers)));
  const html = await serveWithOfferBanner(await serveWithBlog(await serveWithShop(await serveWithOwnerGallery(withTermsLink(await serveWithTrackingNumber(served.html, slug), slug), slug), slug), slug), slug);
  return htmlResponse(withRobotsMeta(html, false), 200, { csp: served.csp, cacheControl: served.cacheControl });
}

/**
 * Issue #176: a shop page (`/shop`, a category, a product, `/cart`), built per
 * request from the live catalog inside the home page's chrome, or undefined
 * when the path is not a shop path or the shop does not serve for this tenant
 * (SHOP_ENABLED off, no catalog store, no visible product), so the caller
 * carries on exactly as before. The CSP keeps `script-src 'none'` on every
 * answer; only a page with a cart form gets `form-action 'self'`. The cart
 * page is never indexable. `indexable` undefined is the preview branch, whose
 * home already carries the preview's robots meta.
 */
async function shopPageResponse(req: NextRequest, slug: string, activePath: string, home: string | undefined, indexable?: boolean): Promise<NextResponse | undefined> {
  if (home === undefined) return undefined;
  const shop = await serveShopPage(slug, activePath, home, {
    cookie: req.cookies.get(CART_COOKIE)?.value ?? null,
    notice: req.nextUrl.searchParams.get("cart"),
  });
  if (shop === null) return undefined;
  if (shop.kind === "error") return htmlResponse(retryLaterPageHtml(), 503);
  if (shop.kind === "not_found") return htmlResponse(pageNotFoundHtml(), 404);
  const html = await serveWithOfferBanner(await serveWithBlog(withTermsLink(shop.html, slug), slug), slug);
  const policy = { csp: shop.form ? SHOP_FORM_CSP : TENANT_SITE_CSP, cacheControl: "no-store, private" };
  if (indexable === undefined) return htmlResponse(html, 200, policy);
  const index = indexable && activePath !== CART_PAGE_PATH;
  return htmlResponse(withRobotsMeta(html, index), 200, policy, index);
}

/**
 * Issue #180: a blog page (`/blog`, `/blog/<post>`), built per request from
 * the tenant's posts inside the home page's chrome, or undefined when the
 * path is not a blog path or no post shows, so the caller carries on as
 * before. No form, so the ordinary CSP. On the published branch
 * `indexable` is the site's index answer, `decorate` adds the outreach
 * notice of a prospect site, and `origin` is the canonical origin: the
 * parameters #185's `shopPageResponse` takes, so its per-site check
 * (`siteIndexable`, `withProspectNotice`, the verified custom domain) drops
 * straight in.
 */
async function outreachDecorator(slug: string, businessName: string): Promise<(html: string) => string> {
  const outreach = await servesAsOutreach(slug);
  return (html) => (outreach ? withOutreachNotice(html, businessName, slug) : html);
}
async function blogPageResponse(
  slug: string,
  activePath: string,
  home: string | undefined,
  indexable?: boolean,
  decorate: (html: string) => string = (html) => html,
  origin?: string,
): Promise<NextResponse | undefined> {
  if (home === undefined) return undefined;
  const blog = await serveBlogPage(slug, activePath, home, undefined, origin);
  if (blog === null) return undefined;
  if (blog.kind === "error") return htmlResponse(retryLaterPageHtml(), 503);
  if (blog.kind === "not_found") return htmlResponse(pageNotFoundHtml(), 404);
  const html = await serveWithOfferBanner(await serveWithShop(withTermsLink(decorate(blog.html), slug), slug), slug);
  if (indexable === undefined) return htmlResponse(html, 200);
  return htmlResponse(withRobotsMeta(html, indexable), 200, undefined, indexable);
}

/**
 * Issue #176: a published tenant's `/sitemap.xml` with the shop on, its pages
 * and the shop's, only while the site is indexable. Undefined otherwise, so
 * the caller answers the ordinary 404.
 */
async function sitemapResponse(slug: string, pages: Readonly<Record<string, string>>, indexable: boolean): Promise<NextResponse | undefined> {
  const home = pages["/"];
  if (home === undefined) return undefined;
  let xml: string | null;
  try {
    // Issue #180: the blog's list and posts ride along; with no shop, the blog alone opens the sitemap.
    const blogPaths = indexable ? await blogSitemapPaths(slug) : [];
    const paths = [...Object.keys(pages), ...blogPaths];
    xml = await shopSitemap(slug, home, paths, indexable);
    const origin = canonicalOrigin(home);
    if (xml === null && blogPaths.length > 0 && origin !== null) xml = tenantSitemapXml(origin, paths);
  } catch {
    return htmlResponse(retryLaterPageHtml(), 503);
  }
  if (xml === null) return undefined;
  return new NextResponse(xml, {
    status: 200,
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "no-store, private", "x-content-type-options": "nosniff" },
  });
}

/**
 * Issue #74: `/privacy` on every client site, and `/terms` on one whose
 * texting program is on, in the business's name, inside the home page's chrome. Undefined for any other path, so the
 * caller serves its own page. Reaching here already means the visitor may see
 * this site: on a preview the share token was checked upstream, and on a
 * published host the page is public, as Twilio's reviewer needs it to be.
 * `indexable` is undefined on the preview branch, whose home page already
 * carries the preview's robots meta. No quote form is ever drawn on these
 * pages, so the CSP keeps `form-action 'none'`.
 */
async function legalPage(req: NextRequest, slug: string, activePath: string, home: string | undefined, indexable?: boolean): Promise<NextResponse | undefined> {
  const kind = tenantLegalKindOf(activePath);
  if (kind === null) return undefined;
  if (home === undefined) return htmlResponse(pageNotFoundHtml(), 404);
  const site = req.headers.get("x-northlight-host") ?? req.headers.get("host") ?? "";
  let html: string | null;
  try {
    html = await tenantLegalDocument(kind, activePath, { slug, home, site }, defaultTenantLegalDeps(surfaceOf(req.headers)));
  } catch {
    return htmlResponse(retryLaterPageHtml(), 503);
  }
  if (html === null) return htmlResponse(pageNotFoundHtml(), 404);
  const linked = await serveWithOfferBanner(withTermsLink(html, slug), slug);
  if (indexable === undefined) return htmlResponse(linked, 200);
  return htmlResponse(withRobotsMeta(linked, indexable), 200, undefined, indexable);
}
