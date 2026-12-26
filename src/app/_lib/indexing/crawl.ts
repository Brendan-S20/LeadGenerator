/**
 * A tenant host's own `robots.txt`, `sitemap.xml` and canonical link (issue
 * #41, ADR-0055), decided per request from the site's index approval. Pure
 * text helpers; the site route decides `indexable` and the canonical origin.
 */

export const TENANT_ROBOTS_PATH = "/robots.txt";
export const TENANT_SITEMAP_PATH = "/sitemap.xml";

export function isTenantCrawlPath(path: string): path is typeof TENANT_ROBOTS_PATH | typeof TENANT_SITEMAP_PATH {
  return path === TENANT_ROBOTS_PATH || path === TENANT_SITEMAP_PATH;
}

/**
 * A public site that is not listed. Crawling stays allowed on purpose: every
 * page sends noindex, and a crawler that may not fetch a page never reads it,
 * so a disallow could leave a site that was listed before in the results. No
 * sitemap is named, and /sitemap.xml answers 404.
 */
export const UNLISTED_ROBOTS_TXT = "User-agent: *\nAllow: /\n";

/** Approved: allow everything and name the sitemap. A preview host: `Disallow: /`. */
export function tenantRobotsTxt(indexable: boolean, origin: string): string {
  if (!indexable) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}${TENANT_SITEMAP_PATH}\n`;
}

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export interface SitemapEntry {
  readonly path: string;
  /** W3C date (YYYY-MM-DD), only when it is the day this page's content last changed. */
  readonly lastmod?: string | null;
}

/**
 * The approved pages on the canonical origin, in the site's own order. Only
 * called for an approved site. A path appears once, at its first position.
 */
export function tenantSitemapXml(origin: string, entries: readonly (string | SitemapEntry)[]): string {
  const seen = new Set<string>();
  const urls = entries
    .map((e) => (typeof e === "string" ? { path: e } : e))
    .filter((e) => (seen.has(e.path) ? false : (seen.add(e.path), true)))
    .map((e) => `  <url><loc>${esc(canonicalUrl(origin, e.path))}</loc>${e.lastmod ? `<lastmod>${esc(e.lastmod)}</lastmod>` : ""}</url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/**
 * The tenant legal pages that serve and are linked from every page (issue
 * #478, S2): /privacy always, /terms only while the texting program is on
 * (it answers 404 otherwise, and a sitemap must not list a 404).
 */
export function tenantLegalSitemapPaths(texting: boolean): string[] {
  return texting ? ["/privacy", "/terms"] : ["/privacy"];
}

/** The calendar date of an ISO timestamp for `<lastmod>`, or null when there is none or it does not parse. */
export function sitemapDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

export function canonicalUrl(origin: string, path: string): string {
  return path === "/" ? origin : `${origin}${path}`;
}

const CANONICAL_LINK = /<link rel="canonical" href="([^"]*)">\n?/;
const OG_URL = /<meta property="og:url" content="[^"]*">/;
/** The share card's two tags (issue #485); group 2 is the origin it was rendered on. */
const SHARE_IMAGE = /(<meta (?:property="og:image"|name="twitter:image") content=")([^"]*)(\/_share-card\.png">)/g;
const JSON_LD_SCRIPT = /<script type="application\/ld\+json">[\s\S]*?<\/script>/g;

/**
 * The served document's canonical link: on an approved page, this path on
 * the canonical origin (the custom domain once one is verified, else the
 * public subdomain); on a noindex page, no canonical at all, since a page
 * that is not to be indexed must not name a canonical for search.
 *
 * On an approved page the structured data follows: every URL the renderer
 * built on the site's stored origin (the LocalBusiness `url`, the breadcrumb
 * items, a product's offer URL) is moved to the canonical origin, so search
 * reads one host everywhere. Only the JSON-LD scripts are touched, and only
 * the stored origin the canonical link named.
 */
export function withCanonical(html: string, indexable: boolean, origin: string, path: string): string {
  // Issue #485: noindex or not, the share card is named on the origin that serves it, not one that 301s.
  const carded = html.replace(SHARE_IMAGE, (_w, open: string, _from: string, close: string) => `${open}${esc(origin)}${close}`);
  if (!indexable) return carded.replace(CANONICAL_LINK, "");
  const stored = storedOrigin(html);
  const url = esc(canonicalUrl(origin, path));
  // Issue #478: the share tag's URL is the canonical, on the same origin.
  const canonicalized = carded
    .replace(CANONICAL_LINK, `<link rel="canonical" href="${url}">\n`)
    .replace(OG_URL, `<meta property="og:url" content="${url}">`);
  if (stored === null || stored === origin) return canonicalized;
  const quoted = JSON.stringify(stored).slice(1, -1);
  const target = JSON.stringify(origin).slice(1, -1);
  return canonicalized.replace(JSON_LD_SCRIPT, (script) => script.split(`"${quoted}`).join(`"${target}`));
}

/** The origin the renderer wrote its canonical link on, or null when the document carries none. */
export function storedOrigin(html: string): string | null {
  const href = CANONICAL_LINK.exec(html)?.[1];
  if (!href) return null;
  try {
    return new URL(href.replace(/&amp;/g, "&")).origin;
  } catch {
    return null;
  }
}
