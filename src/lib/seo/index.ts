import type { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";
import { pageCapsForTier } from "@/lib/billing/tier-caps";

/**
 * SEO. docs/08-seo-standard.md.
 *
 * Read that document before changing anything here. The short version, because
 * it contradicts most of what is sold as local SEO:
 *
 *   - The website cannot win the local pack. Proximity and having an address in
 *     the city of search are the number two and number four pack factors. City
 *     pages compete in organic results only, never in the map.
 *   - A dedicated page per service is the single best supported on-site factor.
 *     Service pages come before city pages, always.
 *   - FAQPage and HowTo rich results are gone. Shipping that markup produces
 *     nothing. LocalBusiness and BreadcrumbList are the only types with a
 *     documented payoff.
 *   - Schema does not measurably help AI citations. The one controlled study
 *     found no uplift, and a small negative on AI Overviews.
 *   - llms.txt is used by no major AI system. It costs nothing, so we ship it,
 *     but we never sell it.
 */

/** The correct schema.org subtype matters more than any amount of extra markup. */
const SUBTYPE_BY_PACK: Record<PackId, string> = {
  trades_emergency: "HomeAndConstructionBusiness",
  trades_replacement: "RoofingContractor",
  showroom_retail: "Store",
  auto_marine: "AutoRepair",
  professional_b2b: "ProfessionalService",
  medical_dental: "MedicalBusiness",
  apparel_print: "Store",
};

/**
 * Service words that name a trade, matched as whole words in the forms a
 * service name uses. Substring matching read "Lawn care" as a law firm,
 * "Residential siding" as a dentist and "Basement waterproofing" as a roofer.
 * The same word forms as pipeline's `TRADE_SUBTYPE` evidence in dress.ts,
 * which is the guard that decides what reaches a page; this is the pick.
 */
const TRADE_WORDS: readonly [RegExp, string][] = [
  [/\bplumb(?:er|ers|ing)?\b/, "Plumber"],
  [/\belectric(?:al|ian|ians)\b/, "Electrician"],
  [/\b(?:hvac|heating|cooling|furnaces?)\b/, "HVACBusiness"],
  [/\broof(?:s|ing|er|ers)?\b/, "RoofingContractor"],
  [/\bdent(?:al|ist|ists|istry)\b/, "Dentist"],
  [/\b(?:law|legal|attorneys?|lawyers?)\b/, "LegalService"],
];

export function localBusinessType(packId: PackId, primaryService?: string): string {
  const s = (primaryService ?? "").toLowerCase();
  for (const [words, type] of TRADE_WORDS) if (words.test(s)) return type;
  return SUBTYPE_BY_PACK[packId];
}

/**
 * BreadcrumbList for one page. [G] One of the two types with a documented
 * search feature for a local service site.
 *
 * A crumb is emitted only for a path that is a real page. `labelOf` is the
 * lookup: it returns the page's nav label, or undefined for a path that is not
 * a page, and such a path is skipped rather than listed as a crumb that would
 * 404. Without `labelOf` nothing proves an intermediate path exists, so the
 * trail is the site root and this page only. The page itself is always real,
 * so it falls back to its last path segment with dashes as spaces.
 */
export function breadcrumbJsonLd(
  page: Pick<SitePage, "path">,
  siteUrl: string,
  siteName: string,
  labelOf?: (path: string) => string | undefined,
) {
  const parts = page.path.split("/").filter(Boolean);
  const items = [{ name: siteName, url: siteUrl }];
  let acc = "";
  parts.forEach((part, i) => {
    acc += `/${part}`;
    const label = labelOf?.(acc);
    const last = i === parts.length - 1;
    if (label !== undefined) items.push({ name: label, url: siteUrl + acc });
    else if (last) items.push({ name: part.replace(/-/g, " "), url: siteUrl + acc });
  });
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function sitemapXml(pages: SitePage[], siteUrl: string, lastmod: string): string {
  const urls = pages
    .map((p) => `  <url><loc>${siteUrl}${p.path === "/" ? "" : p.path}</loc><lastmod>${lastmod}</lastmod></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt(siteUrl: string, indexable: boolean): string {
  if (!indexable) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

/**
 * The city page gate. docs/08-seo-standard.md section 4.
 *
 * Google's doorway policy names "multiple domain names or pages targeted at
 * specific regions or cities that funnel users to one page", and the scaled
 * content policy names unoriginal content at scale "no matter how it's
 * created". A template with a city variable substituted in is, definitionally,
 * both. A page only publishes when it carries material that find-and-replace
 * could not have produced.
 */
export interface CityPageInputs {
  city: string;
  /** A real job done there, described. */
  localJob?: string;
  /** A review from a customer in that city. */
  localReview?: boolean;
  /** A photo taken in that city. */
  localPhoto?: boolean;
  /** Something true about serving that city specifically: housing stock, permits, drive time. */
  localDetail?: string;
  /** Reachable from site navigation, not sitemap only. */
  linkedFromNav: boolean;
}

export interface CityPageVerdict {
  publishable: boolean;
  missing: string[];
}

export function canPublishCityPage(inputs: CityPageInputs): CityPageVerdict {
  const missing: string[] = [];
  if (!inputs.localJob) missing.push("a real job done in this city, described");
  if (!inputs.localReview && !inputs.localPhoto) missing.push("a review or a photo from this city");
  if (!inputs.localDetail) missing.push("a service detail specific to this city");
  if (!inputs.linkedFromNav) missing.push("a link from site navigation, since sitemap-only pages read as doorways");
  return { publishable: missing.length === 0, missing };
}

export interface PageIdentity {
  readonly path: string;
  readonly title?: string;
  readonly navLabel?: string;
  readonly purpose?: string;
}

export type PageCapKind = "service" | "town";

export interface PageCapViolation {
  readonly kind: PageCapKind;
  readonly path: string;
  readonly cap: number;
  readonly matched: readonly string[];
}

function slugOf(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function searchablePageText(page: PageIdentity): string {
  return slugOf([page.path, page.title ?? "", page.navLabel ?? "", page.purpose ?? ""].join(" "));
}

function matchingIndexes(page: PageIdentity, names: readonly string[]): number[] {
  const haystack = searchablePageText(page);
  const out: number[] = [];
  names.forEach((name, index) => {
    const slug = slugOf(name);
    if (slug === "") return;
    if (new RegExp(`(^|-)${escapeRegExp(slug)}($|-)`).test(haystack)) out.push(index);
  });
  return out;
}

/**
 * Issue #478 (T7): a town page is a page at its own address for a town, so the
 * town is read from the path alone. A service page's title or purpose naming
 * the town it serves ("Tune-ups in Halvernook") does not make it a town page.
 */
function townIndexes(page: PageIdentity, towns: readonly string[]): number[] {
  return matchingIndexes({ path: page.path }, towns);
}

function matchedNames(indexes: readonly number[], names: readonly string[]): string[] {
  return indexes.map((i) => names[i]).filter((name): name is string => Boolean(name));
}

function isCorePage(path: string): boolean {
  return path === "/" || /^\/(about|contact|privacy|terms)(?:\/|$)/.test(path);
}

function allowedByOwnerOrder(indexes: readonly number[], cap: number): boolean {
  return indexes.length === 0 || indexes.some((index) => index < cap);
}

/** Bound town page count to the territory actually served and the tenant tier. */
export function cityPageCap(serviceArea: string[], tier?: string | null): number {
  return Math.min(serviceArea.length, pageCapsForTier(tier).townPages);
}

/** Drop capped service and town pages before WRITE spends tokens on them. */
export function capSitePlan(plan: SitePlan, facts: BusinessFacts, tier?: string | null): SitePlan {
  const caps = pageCapsForTier(tier);
  const services = facts.services.map((service) => service.name);
  const towns = facts.serviceArea;
  const pages = plan.pages.filter((page) => {
    if (isCorePage(page.path)) return true;
    const serviceMatches = matchingIndexes(page, services);
    if (!allowedByOwnerOrder(serviceMatches, caps.servicePages)) return false;
    // Issue #478 (T7): a page about a service is a service page, even when its
    // title names the town ("Roof repair in Troy"). Only a page that names a
    // town and no service is a town page, and only that counts on the town cap.
    if (serviceMatches.length > 0) return true;
    const townMatches = townIndexes(page, towns);
    if (!allowedByOwnerOrder(townMatches, caps.townPages)) return false;
    return true;
  });
  return pages.length > 0 ? { ...plan, pages } : plan;
}

export function pageCapViolations(pages: readonly PageIdentity[], facts: BusinessFacts, tier?: string | null): PageCapViolation[] {
  const caps = pageCapsForTier(tier);
  const services = facts.services.map((service) => service.name);
  const towns = facts.serviceArea;
  const violations: PageCapViolation[] = [];
  const servicePages: PageIdentity[] = [];
  const townPages: PageIdentity[] = [];
  for (const page of pages) {
    if (isCorePage(page.path)) continue;
    const serviceMatches = matchingIndexes(page, services);
    if (serviceMatches.length > 0) {
      servicePages.push(page);
      if (!allowedByOwnerOrder(serviceMatches, caps.servicePages)) {
        violations.push({ kind: "service", path: page.path, cap: caps.servicePages, matched: matchedNames(serviceMatches, services) });
      }
    }
    if (serviceMatches.length > 0) continue; // Issue #478 (T7): see capSitePlan.
    const townMatches = townIndexes(page, towns);
    if (townMatches.length > 0) {
      townPages.push(page);
      if (!allowedByOwnerOrder(townMatches, caps.townPages)) {
        violations.push({ kind: "town", path: page.path, cap: caps.townPages, matched: matchedNames(townMatches, towns) });
      }
    }
  }
  if (servicePages.length > caps.servicePages) {
    violations.push({ kind: "service", path: "*", cap: caps.servicePages, matched: servicePages.map((page) => page.path) });
  }
  if (townPages.length > caps.townPages) {
    violations.push({ kind: "town", path: "*", cap: caps.townPages, matched: townPages.map((page) => page.path) });
  }
  return violations;
}

export interface TownPage {
  readonly path: string;
  readonly town: string;
}

/**
 * The pages that are town pages: their path names a confirmed service-area
 * town and the page names no confirmed service (issue #478, T7). Core pages
 * never are.
 */
export function townPagesOf(pages: readonly PageIdentity[], facts: BusinessFacts): TownPage[] {
  const services = facts.services.map((service) => service.name);
  const out: TownPage[] = [];
  for (const page of pages) {
    if (isCorePage(page.path)) continue;
    if (matchingIndexes(page, services).length > 0) continue;
    const towns = matchedNames(townIndexes(page, facts.serviceArea), facts.serviceArea);
    if (towns[0] !== undefined) out.push({ path: page.path, town: towns[0] });
  }
  return out;
}


/**
 * The city page gate on the publish path (issue #478, T8): every town page,
 * judged by `canPublishCityPage`. The facts record holds no per-town job,
 * review, photo or detail yet, so today every town page fails here with what
 * it is missing, which is the intended answer until that evidence exists.
 * Every plan page is in the site menu, so `linkedFromNav` is true for them.
 */
export function cityPageGateFailures(pages: readonly PageIdentity[], facts: BusinessFacts): Array<TownPage & { missing: string[] }> {
  return townPagesOf(pages, facts)
    .map((page) => ({ ...page, missing: canPublishCityPage({ city: page.town, linkedFromNav: true }).missing }))
    .filter((page) => page.missing.length > 0);
}

export function planSeoSummary(plan: SitePlan, facts: BusinessFacts, tier?: string | null) {
  const servicePages = plan.pages.filter((p) => p.path !== "/" && !/contact|about/.test(p.path)).length;
  return {
    servicePages,
    serviceCount: facts.services.length,
    cityPageCap: cityPageCap(facts.serviceArea, tier),
    note:
      servicePages < facts.services.length
        ? "A dedicated page per service is the best supported on-site factor. Some services have no page."
        : "Every confirmed service has its own page.",
  };
}
