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

/** Approved: allow everything and name the sitemap. Anything else: `Disallow: /`. */
export function tenantRobotsTxt(indexable: boolean, origin: string): string {
  if (!indexable) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}${TENANT_SITEMAP_PATH}\n`;
}

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** The approved pages on the canonical origin, in the site's own order. Only called for an approved site. */
export function tenantSitemapXml(origin: string, paths: readonly string[]): string {
  const urls = paths.map((p) => `  <url><loc>${esc(canonicalUrl(origin, p))}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function canonicalUrl(origin: string, path: string): string {
  return path === "/" ? origin : `${origin}${path}`;
}

const CANONICAL_LINK = /<link rel="canonical" href="([^"]*)">\n?/;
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
  if (!indexable) return html.replace(CANONICAL_LINK, "");
  const stored = storedOrigin(html);
  const canonicalized = html.replace(CANONICAL_LINK, `<link rel="canonical" href="${esc(canonicalUrl(origin, path))}">\n`);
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
