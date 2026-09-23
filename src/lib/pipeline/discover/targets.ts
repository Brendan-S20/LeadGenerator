import type { DiscoveredVia } from "@/lib/schemas/discover";
import { registeredDomain } from "./domain";
import { pageLinks, parseSitemap } from "./html";

/**
 * Which pages DISCOVER asks for, and how it learns they exist. INV-23's page
 * cap names "about, contact, the services hub, a service area page, and the
 * services hub's direct children"; sprint 2026-09-23-k adds a dedicated hours
 * page, because small businesses often keep hours on a page of their own.
 *
 * The pilot crawl (journal, sprint j close) found sites that served HTML but
 * yielded one page, because the old patterns only matched `/about` and
 * `/contact` exactly. Real small-business sites write `/About-Us.html`,
 * `/contact_us/`, `/pages/about.php`, `/our-services/` and absolute links to
 * their own `www` host. This module matches those by path segment, case
 * insensitively, with hyphen, underscore and extension variants folded, and
 * nothing here loosens a politeness rule: every URL it returns still goes
 * through the fetcher's scope, robots, rate and page-cap checks.
 */

export const TARGET_KINDS = ["about", "contact", "services", "service_area", "hours", "service_child"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** Kinds that decide whether discovery "found the obvious pages". */
export const CORE_KINDS: readonly TargetKind[] = ["about", "contact", "services"];

export interface Target {
  url: URL;
  kind: TargetKind;
  via: DiscoveredVia;
}

/**
 * How many of each kind one crawl will queue. A site with five location pages
 * or three About variants should not spend the whole page cap on one kind.
 * Service children are bounded by the page cap alone, as before.
 */
const PER_KIND_CAP: Record<TargetKind, number> = {
  about: 2,
  contact: 2,
  services: 2,
  service_area: 2,
  hours: 1,
  service_child: Number.POSITIVE_INFINITY,
};

/** Extensions that still mean "an HTML page" on a small-business server. */
const PAGE_EXTENSION = /\.(?:html?|shtml|php|aspx?|cfm|jsp)$/i;

/** Anything else with an extension is a file, not a page. */
const OTHER_EXTENSION = /\.[a-z0-9]{1,5}$/i;

/**
 * First segments that merely contain pages: `/pages/about`, `/en/contact`,
 * `/index.php/services`. A target may sit one level under one of these.
 * `blog`, `news`, `category` and friends are deliberately absent, so a post
 * titled "about-roof-warranties" is never mistaken for the About page.
 */
const CONTAINERS = new Set(["pages", "page", "p", "en", "en-us", "us", "site", "home", "info", "index-php", "main", "company"]);

const HUB = /^(?:services?|our-services|what-we-do|services-offered|service-list)$/;

const VOCABULARY: ReadonlyArray<[Exclude<TargetKind, "service_child">, RegExp]> = [
  ["about", /^(?:about(?:-?us)?|about(?:-[a-z0-9]+){1,3}|our-story|our-company|company|who-we-are|our-history|history|meet-the-team|our-team)$/],
  ["contact", /^(?:contact(?:-?us)?|contact(?:-[a-z0-9]+){1,3}|get-in-touch|location|locations|our-location|directions|find-us|visit-us|reach-us)$/],
  ["services", HUB],
  ["service_area", /^(?:service-areas?|areas?-we-serve|areas?-served|where-we-(?:serve|work)|coverage(?:-areas?)?|communities-(?:we-)?served)$/],
  ["hours", /^(?:hours|business-hours|office-hours|store-hours|shop-hours|hours-of-operation|hours-(?:and-)?locations?|locations?-(?:and-)?hours)$/],
];

/**
 * A path's segments, lowercased and folded: percent-decoded, underscores and
 * spaces to hyphens, a page extension dropped from the last segment, and a
 * trailing `-1` style duplicate counter dropped (site builders mint
 * `/about-1` when a page is recreated). Null for a file that is not a page.
 */
export function foldedSegments(pathname: string): string[] | null {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // keep the raw path; the vocabulary simply will not match odd bytes
  }
  const raw = decoded.split("/").filter((s) => s.length > 0);
  const last = raw[raw.length - 1];
  if (last !== undefined) {
    if (PAGE_EXTENSION.test(last)) raw[raw.length - 1] = last.replace(PAGE_EXTENSION, "");
    else if (OTHER_EXTENSION.test(last) && !/^index\.php$/i.test(last)) return null;
  }
  return raw.map((s) =>
    s
      .toLowerCase()
      .replace(/[_\s.+]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^-|-$/g, "")
      .replace(/-\d{1,2}$/, ""),
  );
}

/** The kind of page a path names, or null when it is none of the targets. */
export function classifyPath(pathname: string): TargetKind | null {
  const all = foldedSegments(pathname);
  if (!all || all.length === 0) return null;
  const segs = all.length >= 2 && CONTAINERS.has(all[0] ?? "") ? all.slice(1) : all;
  if (segs.length === 1) {
    const seg = segs[0] ?? "";
    for (const [kind, re] of VOCABULARY) if (re.test(seg)) return kind;
    return null;
  }
  if (segs.length === 2 && HUB.test(segs[0] ?? "") && (segs[1] ?? "").length > 0) return "service_child";
  return null;
}

/** The dedupe key for a page: host and folded-case path without a trailing slash. */
export function pageKey(url: URL): string {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "").toLowerCase() : "/";
  return `${url.host.toLowerCase()}${path || "/"}`;
}

function sameSite(u: URL, scope: string): boolean {
  return (u.protocol === "http:" || u.protocol === "https:") && registeredDomain(u.hostname) === scope;
}

/** The URL we would request: the path as the site wrote it, no query, no fragment. */
function requestUrl(u: URL): URL {
  return new URL(u.pathname, u.origin);
}

/**
 * Target pages linked from one page, ordered by kind (about, contact, services
 * hub, service area, hours, service children) and, within a kind, nav links
 * before body links, then document order. A link that appears in both a nav
 * and the body is tagged `nav`. Same registered domain only, absolute or
 * relative; query and fragment dropped so a tracking parameter cannot mint a
 * new page.
 */
export function linkTargets(html: string, pageUrl: string, scope: string, only?: readonly TargetKind[]): Target[] {
  const base = new URL(pageUrl);
  const byKey = new Map<string, Target & { order: number }>();
  let order = 0;
  for (const link of pageLinks(html)) {
    let u: URL;
    try {
      u = new URL(link.href, base);
    } catch {
      continue;
    }
    if (!sameSite(u, scope)) continue;
    const kind = classifyPath(u.pathname);
    if (!kind || (only && !only.includes(kind))) continue;
    const key = pageKey(u);
    const held = byKey.get(key);
    if (held) {
      if (link.inNav && held.via !== "nav") held.via = "nav";
      continue;
    }
    byKey.set(key, { url: requestUrl(u), kind, via: link.inNav ? "nav" : "anchor", order: order++ });
  }
  return orderTargets([...byKey.values()]);
}

function orderTargets<T extends Target & { order: number }>(targets: T[]): Target[] {
  return targets
    .sort(
      (a, b) =>
        TARGET_KINDS.indexOf(a.kind) - TARGET_KINDS.indexOf(b.kind) ||
        (a.via === "nav" ? 0 : 1) - (b.via === "nav" ? 0 : 1) ||
        a.order - b.order,
    )
    .map(({ url, kind, via }) => ({ url, kind, via }));
}

/** At most this many page URLs are taken from a sitemap, so the page cap still binds with room to spare. */
export const SITEMAP_TAKE = 6;

/**
 * Target pages listed in a sitemap document. HTML-looking, same registered
 * domain, matching the vocabulary, capped at `SITEMAP_TAKE`, kind-ordered.
 */
export function sitemapTargets(xml: string, scope: string): Target[] {
  const doc = parseSitemap(xml);
  if (doc.kind !== "urlset") return [];
  const byKey = new Map<string, Target & { order: number }>();
  let order = 0;
  for (const loc of doc.locs) {
    let u: URL;
    try {
      u = new URL(loc);
    } catch {
      continue;
    }
    if (!sameSite(u, scope)) continue;
    const kind = classifyPath(u.pathname);
    if (!kind) continue;
    const key = pageKey(u);
    if (byKey.has(key)) continue;
    byKey.set(key, { url: requestUrl(u), kind, via: "sitemap", order: order++ });
  }
  return orderTargets([...byKey.values()]).slice(0, SITEMAP_TAKE);
}

/**
 * The child sitemaps of a sitemap index worth one request: same registered
 * domain, plain `.xml` (a `.gz` is never read), pages-sitemaps first because
 * that is where WordPress, Yoast and most builders list static pages.
 */
export function sitemapChildren(xml: string, scope: string): URL[] {
  const doc = parseSitemap(xml);
  if (doc.kind !== "index") return [];
  const out: Array<{ url: URL; rank: number; order: number }> = [];
  let order = 0;
  for (const loc of doc.locs) {
    let u: URL;
    try {
      u = new URL(loc);
    } catch {
      continue;
    }
    if (!sameSite(u, scope) || !/\.xml$/i.test(u.pathname)) continue;
    const name = u.pathname.toLowerCase();
    const rank = /page/.test(name) ? 0 : /post|product|categor|tag|author|blog|news/.test(name) ? 2 : 1;
    out.push({ url: new URL(u.pathname, u.origin), rank, order: order++ });
  }
  return out.sort((a, b) => a.rank - b.rank || a.order - b.order).map((c) => c.url);
}

/**
 * The last resort, when discovery found fewer than three pages: the common
 * paths, tried directly. A 404 is a cheap no. Robots still governs each, and
 * each spends the same page budget as any other request.
 */
export const PROBES: ReadonlyArray<{ kind: TargetKind; paths: readonly string[] }> = [
  { kind: "about", paths: ["/about", "/about.html"] },
  { kind: "contact", paths: ["/contact", "/contact.html"] },
  { kind: "services", paths: ["/services", "/services.html"] },
];

/**
 * Admits targets into a crawl queue in order, dropping a page already queued
 * or visited and holding each kind to its cap. The caller owns the queue; this
 * owns only the bookkeeping, so the three discovery sources (links, sitemap,
 * probes) all obey the same rule.
 */
export class TargetBook {
  private readonly keys = new Set<string>();
  private readonly counts = new Map<TargetKind, number>();

  has(url: URL): boolean {
    return this.keys.has(pageKey(url));
  }

  /** Marks a URL as seen without queuing it: the home page, a redirect's landing page. */
  mark(url: URL): void {
    this.keys.add(pageKey(url));
  }

  admit(target: Target): boolean {
    const key = pageKey(target.url);
    if (this.keys.has(key)) return false;
    const n = this.counts.get(target.kind) ?? 0;
    if (n >= PER_KIND_CAP[target.kind]) return false;
    this.keys.add(key);
    this.counts.set(target.kind, n + 1);
    return true;
  }

  queued(kind: TargetKind): number {
    return this.counts.get(kind) ?? 0;
  }
}
