import { tenantCacheHeaders } from "@/app/_lib/tenant-cache";
import { NextResponse, type NextRequest } from "next/server";
import { withClaimToken } from "@/app/_lib/accounts/claim-access";
import { refusalBody } from "@/app/_lib/preview-gate";
import { PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { requestSite } from "@/app/_lib/sites/generate";
import { pageNotFoundHtml, pendingPageHtml, retryLaterPageHtml } from "@/app/_lib/sites/pages";
import { defaultEligibilityDeps, surfaceOf } from "@/app/_lib/leads/eligibility";
import { serveWithLeadForm } from "@/app/_lib/leads/live-form";
import { SHOP_CHECKOUT_CSP, SHOP_FORM_CSP, TENANT_SITE_CSP } from "../csp";
import { INDEXABLE_HEADER } from "@/middleware";
import { loadSubscription } from "@/app/_lib/billing/store";
import { readPublishable, withRobotsMeta, type PublishableSite } from "@/app/_lib/publish/pages";
import { PUBLISH_VIEW_PARAM, PUBLISH_VIEW_VALUE } from "@/app/_lib/publish/review";
import { publishStore } from "@/app/_lib/publish/store";
import { servesAsOutreach } from "@/app/_lib/publish/outreach";
import { withOutreachNotice } from "@/app/_lib/publish/outreach-notice";
import { customDomainStillServes } from "@/app/_lib/domains/serving";
import { tenantDomainForOps } from "@/app/_lib/ops/domains";
import { isOwnDomain } from "@/lib/domains/host";
import { indexApproval, siteListed } from "@/app/_lib/indexing/approve";
import { PROSPECT_SITES_PUBLIC } from "@/app/_lib/indexing/flag";
import { isTenantCrawlPath, sitemapDate, TENANT_ROBOTS_PATH, tenantLegalSitemapPaths, tenantRobotsTxt, tenantSitemapXml, UNLISTED_ROBOTS_TXT, withCanonical } from "@/app/_lib/indexing/crawl";
import { prospectNoticeLinks, withProspectNotice } from "@/app/_lib/indexing/prospect-notice";
import { tenantLegalKindOf } from "@/app/_lib/legal/tenant";
import { defaultTenantLegalDeps, tenantLegalDocument } from "@/app/_lib/legal/tenant-page";
import { textingProgramOn } from "@/lib/compliance/texting";
import { LEGAL_LINKS_HTML, LEGAL_LINKS_WITH_TERMS_HTML, withoutShareImage } from "@/lib/render/html";
import { serveWithOpenNow } from "@/app/_lib/town-pages/open-now";
import { serveWithOfferBanner } from "@/app/_lib/site-offers/banner";
import { serveWithOwnerGalleryAt } from "@/app/_lib/owner-gallery/serve";
import { serveWithTownPhoto as serveWithTownPhotoAt } from "@/app/_lib/accounts/town-photo";
import { serveWithHeldPhotos } from "@/app/_lib/takedown/held-page";
import { landingDocument, LANDING_PAGES_INDEXABLE } from "@/app/_lib/command-service/landing";
import { serveWithTrackingNumber } from "@/app/_lib/call-tracking/site";
import { CART_COOKIE, CART_PAGE_PATH } from "@/app/_lib/shop/cart";
import { CANCELED_PATH, THANKS_PATH } from "@/app/_lib/shop/checkout";
import { serveShopPage, serveWithShop, shopSitemapPathsFor } from "@/app/_lib/shop/storefront-serve";
import { blogSitemapPaths, serveBlogPage, serveWithBlog } from "@/app/_lib/blog/serve";
import { serveCustomOrderPage, serveWithCustomOrderLink } from "@/app/_lib/shop/custom-order-serve";
import { serveLocationPage } from "@/app/_lib/locations/serve";
import { shareCard, SHARE_CARD_PATH } from "@/lib/render/share-card";
import { shareCardPng } from "@/app/_lib/share-card/image";
import { getsShareCard } from "@/app/_lib/share-card/paying";
import { servedVersionFacts } from "@/app/_lib/sites/published-facts";
import { withServedFacts } from "@/app/_lib/sites/served-facts";
import type { BusinessFacts } from "@/lib/schemas/site";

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
      // SQL-resolved branches set) of a paid site its owner approved
      // (`siteListed`, issue #41, ADR-0055). Every preview, error and
      // pending page is noindex.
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

/** The site's 404. Issue #903: its number follows the site's other pages, tracking number included (issue #11). */
async function pageNotFound(slug: string, home: string | undefined): Promise<NextResponse> {
  return htmlResponse(await serveWithTrackingNumber(pageNotFoundHtml(home), slug), 404);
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
  if (req.headers.get(INDEXABLE_HEADER) === "1") return servePublishedPinned(req, slug, activePath);

  // Issue #41: a preview host's robots.txt disallows everything; its sitemap
  // is the page 404 it always was. Answered before any store read.
  if (activePath === TENANT_ROBOTS_PATH) return textResponse(tenantRobotsTxt(false, ""), "text/plain; charset=utf-8");
  // Issue #485: the share card exists for a published, paying site only, so no card is drawn here, token or not.
  if (activePath === SHARE_CARD_PATH) return htmlResponse(pageNotFoundHtml(), 404);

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
  const location = await locationPageResponse(slug, activePath, outcome.pages["/"]);
  if (location !== undefined) return location;
  // Issue #70: an ad landing page is built per request beside the stored pages (`landingDocument`).
  const html = outcome.pages[activePath] ?? (await landingDocument(slug, activePath, "preview")) ?? undefined;
  if (html === undefined) return pageNotFound(slug, outcome.pages["/"]);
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
  // Issue #257: a held photo's alt goes neutral while it shows the placeholder.
  return htmlResponse(await serveWithHeldPhotos(await serveWithOfferBanner(await serveWithBlog(await withShopLinks(await serveWithTownPhotoAt(await serveWithOwnerGalleryAt(withTermsLink(tracked, slug), slug, activePath), slug, activePath), slug), slug), slug), slug), 200, {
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
 * Issue #520: the whole published response reads the record with the facts
 * the served version was built from (`builtFacts`, checked against its
 * digest), so a fact the owner saved and has not confirmed reaches no public
 * page: not the home page, legal pages, shop, blog, custom orders or ad
 * landing pages. A version without `builtFacts` (built before #520) reads the
 * record as it is, and a fact change answers the 404 it always did.
 */
async function servePublishedPinned(req: NextRequest, slug: string, activePath: string): Promise<NextResponse> {
  let built: BusinessFacts | null;
  try {
    built = await servedVersionFacts(slug);
  } catch {
    return htmlResponse(retryLaterPageHtml(), 503);
  }
  return built ? withServedFacts(slug, built, () => servePublished(req, slug, activePath)) : servePublished(req, slug, activePath);
}

/**
 * A published page: the publish render (`readPublishable`), only while the
 * served version is the one the last publish put live. A photo promote or
 * stock takedown on a live site publishes its own version when the publish
 * gate passes it (`publish/media-republish.ts`). Any other swap, a
 * regenerate included, answers the retry page until the owner reviews and it
 * publishes again, so nothing the publish gate did not pass is ever public. The plain 200 page is
 * edge-cacheable for a short time (issue #283, `app/_lib/tenant-cache.ts`):
 * the middleware's published check runs before the CDN on every request, and
 * an unpublish, take-down, photo swap, approval change or custom-domain
 * attach, check or removal deletes the tenant's tagged copies. Every refusal, error, form, shop and crawl response stays `no-store`.
 */
async function servePublished(req: NextRequest, slug: string, activePath: string): Promise<NextResponse> {
  // Second lock: the tenant's own status, beside the middleware's SQL rule.
  // A store error here or in the domain check answers the retry page.
  let liveRef: string | null;
  let publishedAt: string | null = null;
  const host = (req.headers.get("x-northlight-host") ?? req.headers.get("host") ?? "").toLowerCase();
  try {
    const store = publishStore();
    if ((await store.state(slug)).status !== "live") return htmlResponse(refusalBody(), 404);
    // On a custom domain, also the domain row: still this host's and still
    // verified, whatever the middleware cached (ADR-0035).
    if ((await customDomainStillServes(slug, host)) !== "serve") return htmlResponse(refusalBody(), 404);
    const lastPublish = await store.latestEvent(slug, "publish");
    liveRef = lastPublish?.siteRef ?? null;
    publishedAt = lastPublish?.at ?? null;
  } catch {
    return htmlResponse(retryLaterPageHtml(), 503);
  }
  // Issue #41, ADR-0055: one verdict, `siteListed`, decides robots, the
  // canonical, robots.txt and sitemap.xml: a set approval, a paying plan and
  // the owner's approval of the version being served. An outreach site has no
  // plan, so it is noindex whatever is set, with its notice as before.
  const outreach = await servesAsOutreach(slug);
  const approval = await indexApproval(slug);
  const listable = approval.approvedAt !== null && !outreach ? await readPublishable(slug) : null;
  const approved = listable !== null && listable.ok && listable.site.ref === liveRef && (await siteListed(slug, approval, listable.site));
  const canonical = await canonicalOrigin(slug, host);
  // Once a custom domain is verified it is the canonical host: an approved
  // page on the subdomain sends its visitor there (301), so one address is
  // in search. A noindex site keeps serving on its subdomain untouched.
  if (approved && canonical.redirect) return permanentRedirect(canonical.origin, activePath, req.nextUrl.search);
  if (activePath === TENANT_ROBOTS_PATH) return textResponse(approved ? tenantRobotsTxt(true, canonical.origin) : UNLISTED_ROBOTS_TXT, "text/plain; charset=utf-8");
  // Issue #520: inside `servePublishedPinned`, the record carries the live version's own facts.
  const read = listable ?? (await readPublishable(slug));
  if (!read.ok) return htmlResponse(refusalBody(), 404);
  if (liveRef !== read.site.ref) return htmlResponse(retryLaterPageHtml(), 503);
  // Issue #485: the card and its tags are a paying customer's only, read from stored records.
  if (activePath === SHARE_CARD_PATH) return (await getsShareCard(slug, read.site)) ? shareCardResponse(slug, read.site, approved) : htmlResponse(pageNotFoundHtml(), 404);
  if (isTenantCrawlPath(activePath)) {
    // The sitemap: the approved pages, and the shop's while it serves (issue
    // #176 review), on the canonical origin. An unapproved site lists nothing,
    // and answers the page 404 it always did.
    if (!approved) return htmlResponse(pageNotFoundHtml(), 404);
    let shopPaths: string[];
    let blogPaths: string[];
    try {
      shopPaths = await shopSitemapPathsFor(slug);
      // Issue #180: the blog's list and each post showing today ride the same sitemap.
      blogPaths = await blogSitemapPaths(slug);
    } catch {
      return htmlResponse(retryLaterPageHtml(), 503);
    }
    // Issue #478: the legal pages are linked from every page and indexable, so
    // they are listed too (/terms only while it serves). The site's own pages
    // carry the last publish date as lastmod: a publish is the only thing that
    // changes their bytes. Shop, blog and legal entries change on their own
    // clocks, so they carry none rather than a date that may be wrong.
    const sitePaths = read.site.index.map((p) => p.path);
    const lastmod = sitemapDate(publishedAt);
    const entries = [
      ...sitePaths.map((path) => ({ path, lastmod })),
      ...tenantLegalSitemapPaths(textingProgramOn(slug)).map((path) => ({ path })),
      ...[...shopPaths, ...blogPaths].map((path) => ({ path })),
    ];
    return textResponse(tenantSitemapXml(canonical.origin, entries), "application/xml; charset=utf-8");
  }
  // Issue #98: an outreach site (published before the business bought it)
  // carries the take-down notice on every page, added here and never stored.
  // Issue #41: once Brendan has approved it and PROSPECT_SITES_PUBLIC is on,
  // the approved prospect notice at the top of every page takes its place.
  // Every page includes /privacy and /terms (`legalPage` below).
  const name = read.site.record.facts.displayName;
  const carded = await getsShareCard(slug, read.site);
  const notice = (page: string): string => {
    const html = carded ? page : withoutShareImage(page);
    if (!outreach) return html;
    return approval.approvedAt !== null && PROSPECT_SITES_PUBLIC ? withProspectNotice(html, name, prospectNoticeLinks(slug)) : withOutreachNotice(html, name, slug);
  };
  const legal = await legalPage(req, slug, activePath, read.site.pages["/"], approved, notice, canonical.origin);
  if (legal !== undefined) return legal;
  // Issue #176 through issue #41: a shop page indexes only with this site's
  // approval (the cart never does), carries the outreach or prospect notice
  // on a prospect site, and takes the canonical origin. The shop's sitemap
  // entries ride the one per-tenant sitemap above.
  const shop = await shopPageResponse(req, slug, activePath, read.site.pages["/"], approved, notice, canonical.origin);
  if (shop !== undefined) return shop;
  // Issue #180: a blog page takes the same per-site answers as the shop.
  const blog = await blogPageResponse(slug, activePath, read.site.pages["/"], approved, notice, canonical.origin);
  if (blog !== undefined) return blog;
  const location = await locationPageResponse(slug, activePath, read.site.pages["/"], approved, notice, canonical.origin);
  if (location !== undefined) return location;
  // Issue #70: a landing page is noindex whatever the approval says, while LANDING_PAGES_INDEXABLE is false.
  const landing = read.site.pages[activePath] === undefined ? await landingDocument(slug, activePath, "publish") : null;
  const page = read.site.pages[activePath] ?? landing ?? undefined;
  if (page === undefined) return pageNotFound(slug, read.site.pages["/"]);
  const served = await serveWithLeadForm(page, slug, defaultEligibilityDeps(surfaceOf(req.headers)));
  const indexable = approved && (landing === null || LANDING_PAGES_INDEXABLE);
  // Issue #176: with the shop on, the Shop link in the menu and the featured products, per response.
  // Issue #487: an auto repair town page may say it is open now, computed per response from the served hours.
  const html = await serveWithHeldPhotos(await serveWithOfferBanner(await serveWithBlog(await withShopLinks(await serveWithTownPhotoAt(await serveWithOwnerGalleryAt(withTermsLink(await serveWithTrackingNumber(await serveWithOpenNow(notice(served.html), slug, activePath), slug), slug), slug, activePath), slug, activePath), slug), slug), slug), slug);
  const canonicalized = withCanonical(html, indexable, canonical.origin, activePath);
  const res = htmlResponse(withRobotsMeta(canonicalized, indexable), 200, { csp: served.csp, cacheControl: served.cacheControl }, indexable);
  // Issue #283: a published page with no live form is edge-cacheable (see
  // `_lib/tenant-cache.ts`). A page whose policy is anything but the plain
  // `no-store, private` (the quote form or shop live) keeps its own header.
  if (served.cacheControl === "no-store, private") for (const [name, value] of Object.entries(tenantCacheHeaders(slug))) res.headers.set(name, value);
  return res;
}

/**
 * Issue #485: the published site's share card, from the stored record alone.
 * The query string is never read. Cached and purged as the page is.
 */
async function shareCardResponse(slug: string, site: PublishableSite, indexable: boolean): Promise<NextResponse> {
  const card = shareCard(site.record.facts, site.inputs.plan.pack);
  if (card === null) return htmlResponse(pageNotFoundHtml(), 404);
  let png: ArrayBuffer;
  try {
    png = await shareCardPng(card, site.inputs);
  } catch {
    return htmlResponse(retryLaterPageHtml(), 503);
  }
  return new NextResponse(png, {
    status: 200,
    headers: {
      "content-type": "image/png",
      "x-content-type-options": "nosniff",
      "x-robots-tag": indexable ? "index, follow" : "noindex, nofollow",
      ...tenantCacheHeaders(slug),
    },
  });
}

/** Issue #176 and #178: the Shop menu link and featured products, then the Custom orders link, per response. */
async function withShopLinks(html: string, slug: string): Promise<string> {
  return serveWithCustomOrderLink(await serveWithShop(html, slug), slug);
}

/**
 * The origin an approved page is canonical on: the request's own host, or,
 * on the tenant's subdomain with a verified custom domain whose certificate
 * is issued, that domain (and `redirect`, so the subdomain sends visitors
 * there). Verified without a cert keeps the subdomain: sending visitors to a
 * host with no certificate would give them a browser security error. A domain read that
 * fails, or files mode, keeps the request's host.
 */
async function canonicalOrigin(slug: string, host: string): Promise<{ readonly origin: string; readonly redirect: boolean }> {
  const own = `https://${host}`;
  if (host === "" || !isOwnDomain(host)) return { origin: own, redirect: false };
  try {
    const row = await tenantDomainForOps(slug);
    if (row !== null && row.status === "verified" && row.ssl === "issued") return { origin: `https://${row.domain}`, redirect: true };
  } catch {
    // Unread: the subdomain stays canonical for this response.
  }
  return { origin: own, redirect: false };
}

function permanentRedirect(origin: string, path: string, search: string): NextResponse {
  const target = new URL(origin);
  target.pathname = path;
  target.search = search;
  const res = NextResponse.redirect(target, 301);
  res.headers.set("cache-control", "no-store, private");
  return res;
}

function textResponse(body: string, contentType: string): NextResponse {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": contentType,
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    },
  });
}

/** The owner's review of one page as it will publish: the same bytes, on the preview host, never indexable. */
async function servePublishView(req: NextRequest, slug: string, activePath: string): Promise<NextResponse> {
  const read = await readPublishable(slug);
  if (!read.ok) return htmlResponse(retryLaterPageHtml(), 503);
  const legal = await legalPage(req, slug, activePath, read.site.pages["/"], false, withoutShareImage);
  if (legal !== undefined) return legal;
  const shop = await shopPageResponse(req, slug, activePath, read.site.pages["/"], false, withoutShareImage);
  if (shop !== undefined) return shop;
  const blog = await blogPageResponse(slug, activePath, read.site.pages["/"], false, withoutShareImage);
  if (blog !== undefined) return blog;
  const location = await locationPageResponse(slug, activePath, read.site.pages["/"], false, withoutShareImage);
  if (location !== undefined) return location;
  const page = read.site.pages[activePath] ?? (await landingDocument(slug, activePath, "publish")) ?? undefined;
  if (page === undefined) return pageNotFound(slug, read.site.pages["/"]);
  const served = await serveWithLeadForm(page, slug, defaultEligibilityDeps(surfaceOf(req.headers)));
  const html = await serveWithHeldPhotos(await serveWithOfferBanner(await serveWithBlog(await withShopLinks(await serveWithTownPhotoAt(await serveWithOwnerGalleryAt(withTermsLink(await serveWithTrackingNumber(served.html, slug), slug), slug, activePath), slug, activePath), slug), slug), slug), slug);
  // Issue #485: the preview host serves no card, so its review names none.
  return htmlResponse(withRobotsMeta(withoutShareImage(html), false), 200, { csp: served.csp, cacheControl: served.cacheControl });
}

/**
 * Issue #176: a shop page (`/shop`, a category, a product, `/cart`), built per
 * request from the live catalog inside the home page's chrome, or undefined
 * when the path is not a shop path or the shop does not serve for this tenant
 * (SHOP_ENABLED off, no catalog store, no visible product), so the caller
 * carries on exactly as before. The CSP keeps `script-src 'none'` on every
 * answer; only a page with a cart form gets `form-action 'self'`, and only
 * the cart page with checkout open adds Stripe's checkout origin (#177). The
 * cart, thank-you and canceled pages are never indexable. `indexable`
 * undefined is the preview branch, whose home already carries the preview's
 * robots meta. On the published branch (issue #41) `indexable` is the site's
 * approval, `decorate` adds the outreach or prospect notice, and `origin` is
 * the canonical origin.
 */
async function shopPageResponse(
  req: NextRequest,
  slug: string,
  activePath: string,
  home: string | undefined,
  indexable?: boolean,
  decorate: (html: string) => string = (html) => html,
  origin?: string,
): Promise<NextResponse | undefined> {
  if (home === undefined) return undefined;
  // Issue #178: the custom order page on an apparel_print site with the shop on.
  // Its form posts only when live; the page is never indexable.
  const custom = await serveCustomOrderPage(slug, activePath, home, surfaceOf(req.headers));
  if (custom !== null) {
    if (custom.kind === "error") return htmlResponse(retryLaterPageHtml(), 503);
    const page = await serveWithOfferBanner(await serveWithBlog(withTermsLink(decorate(custom.html), slug), slug), slug);
    const policy = { csp: custom.live ? SHOP_FORM_CSP : TENANT_SITE_CSP, cacheControl: custom.live ? "private, no-cache" : "no-store, private" };
    if (indexable === undefined) return htmlResponse(page, 200, policy);
    const canonicalized = origin === undefined ? page : withCanonical(page, false, origin, activePath);
    return htmlResponse(withRobotsMeta(canonicalized, false), 200, policy, false);
  }
  const shop = await serveShopPage(slug, activePath, home, {
    cookie: req.cookies.get(CART_COOKIE)?.value ?? null,
    notice: req.nextUrl.searchParams.get("cart"),
    session: req.nextUrl.searchParams.get("session"),
  });
  if (shop === null) return undefined;
  if (shop.kind === "error") return htmlResponse(retryLaterPageHtml(), 503);
  if (shop.kind === "not_found") return pageNotFound(slug, home);
  const html = await serveWithOfferBanner(await serveWithBlog(await serveWithCustomOrderLink(withTermsLink(decorate(shop.html), slug), slug), slug), slug);
  // Issue #177: the cart page with checkout open may send its form to Stripe's origin and nowhere else.
  const policy = { csp: shop.checkout ? SHOP_CHECKOUT_CSP : shop.form ? SHOP_FORM_CSP : TENANT_SITE_CSP, cacheControl: "no-store, private" };
  if (indexable === undefined) return htmlResponse(html, 200, policy);
  // Issue #41: the per-site approval decides, and the cart, thank-you and canceled pages are never indexed (#177).
  const index = indexable && activePath !== CART_PAGE_PATH && activePath !== THANKS_PATH && activePath !== CANCELED_PATH;
  const canonicalized = origin === undefined ? html : withCanonical(html, index, origin, activePath);
  return htmlResponse(withRobotsMeta(canonicalized, index), 200, policy, index);
}

/**
 * Issue #180: a blog page (`/blog`, `/blog/<post>`), built per request from
 * the tenant's posts inside the home page's chrome, or undefined when the
 * path is not a blog path or no post shows, so the caller carries on as
 * before. No form, so the ordinary CSP. `indexable` undefined is the preview
 * branch. On the published branch (issue #41) `indexable` is the site's
 * approval (`siteIndexable`), `decorate` adds the outreach or prospect
 * notice, and `origin` is the canonical origin, as for the shop.
 */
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
  if (blog.kind === "not_found") return pageNotFound(slug, home);
  const html = await serveWithOfferBanner(await withShopLinks(withTermsLink(decorate(blog.html), slug), slug), slug);
  if (indexable === undefined) return htmlResponse(html, 200);
  const canonicalized = origin === undefined ? html : withCanonical(html, indexable, origin, activePath);
  return htmlResponse(withRobotsMeta(canonicalized, indexable), 200, undefined, indexable);
}

/** Issue #71: a location page in the home's chrome; undefined while LOCATIONS_LIVE is false (before any read), so the path 404s as any unknown one. Arguments as for the blog. */
async function locationPageResponse(slug: string, activePath: string, home: string | undefined, indexable?: boolean, decorate: (html: string) => string = (html) => html, origin?: string): Promise<NextResponse | undefined> {
  if (home === undefined) return undefined;
  const served = await serveLocationPage(slug, activePath, home);
  if (served === null) return undefined;
  if (served.kind === "not_found") return pageNotFound(slug, home);
  const html = await serveWithOfferBanner(await serveWithBlog(await withShopLinks(withTermsLink(decorate(served.html), slug), slug), slug), slug);
  if (indexable === undefined) return htmlResponse(html, 200);
  const canonicalized = origin === undefined ? html : withCanonical(html, indexable, origin, activePath);
  return htmlResponse(withRobotsMeta(canonicalized, indexable), 200, undefined, indexable);
}

/**
 * Issue #74: `/privacy` on every client site, and `/terms` on one whose
 * texting program is on, in the business's name, inside the home page's chrome. Undefined for any other path, so the
 * caller serves its own page. Reaching here already means the visitor may see
 * this site: on a preview the share token was checked upstream, and on a
 * published host the page is public, as Twilio's reviewer needs it to be.
 * `indexable` is undefined on the preview branch, whose home page already
 * carries the preview's robots meta. No quote form is ever drawn on these
 * pages, so the CSP keeps `form-action 'none'`. `decorate` is the published
 * branch's notice for an outreach site (issue #41: every page, these too).
 */
async function legalPage(
  req: NextRequest,
  slug: string,
  activePath: string,
  home: string | undefined,
  indexable?: boolean,
  decorate: (html: string) => string = (html) => html,
  origin?: string,
): Promise<NextResponse | undefined> {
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
  if (html === null) return pageNotFound(slug, home);
  const linked = await serveWithOfferBanner(withTermsLink(decorate(html), slug), slug);
  if (indexable === undefined) return htmlResponse(linked, 200);
  // Issue #478 (C2): on the published host the canonical is this path on the
  // canonical origin, as on every other page, not the stored origin the home
  // page was rendered with (which 301s once a custom domain is verified).
  const canonicalized = origin === undefined ? linked : withCanonical(linked, indexable, origin, activePath);
  return htmlResponse(withRobotsMeta(canonicalized, indexable), 200, undefined, indexable);
}
