import { townName } from "@/lib/geo/us-states";
import { townOfPath, usableTownEvidence } from "./town-evidence";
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
  /** Written pages carry sections (a plan carries only their kinds); the city page gate reads them for the town's own words. */
  readonly sections?: ReadonlyArray<string | { readonly kind: string; readonly body?: string }>;
  readonly title?: string;
  readonly navLabel?: string;
  readonly purpose?: string;
}

export type PageCapKind = "service" | "town" | "reserved";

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
 * town is read from the path alone, whatever the title says ("/troy" titled
 * "Roof repair in Troy" is a town page). A service page's title or purpose
 * naming the town it serves ("Tune-ups in Halvernook") does not make it one.
 */
function townIndexes(page: PageIdentity, towns: readonly string[]): number[] {
  // Issue #487: a /areas/ address is exactly one town, so "Troy Heights" never reads as "Troy".
  const exact = townOfPath(page.path, towns);
  if (exact !== undefined) return [towns.indexOf(exact)];
  // Issue #524: "Toledo, OH" names the "/toledo" pages too.
  const named = new Set([towns, towns.map(townName)].flatMap((names) => matchingIndexes({ path: page.path }, names)));
  return [...named].sort((a, b) => a - b);
}

function matchedNames(indexes: readonly number[], names: readonly string[]): string[] {
  return indexes.map((i) => names[i]).filter((name): name is string => Boolean(name));
}

function isCorePage(path: string): boolean {
  return path === "/" || /^\/(about|contact|privacy|terms)(?:\/|$)/.test(path);
}

/**
 * `/go/` is reserved for Command's ad landing pages, which the command-service
 * builds per request. A planned or written page there is never kept or exempted.
 */
function isReservedPath(path: string): boolean {
  return path === "/go" || path.startsWith("/go/");
}

/**
 * Issue #487, Dec 10 target map, ranks 51 to 66: queries that get no page. Read
 * from the address alone, like the town and service caps, so a page cannot
 * dodge the rule with a friendly title. Each is a kind of page the map names:
 * how-to, "best/top/#1", a reviews address, an insurance-claim page, Spanish as
 * its own page, and a DIY or part-lookup page (vinegar and baking soda, lockout kit).
 * Check-engine-light is on the map too but the Thornquay sample ships that page, so it is left to a later call. Reviews are a section on the town page, not a URL.
 * Returns the kind, or null for a page that is allowed.
 */
const UNPUBLISHED_QUERIES: ReadonlyArray<{ kind: string; at: RegExp }> = [
  { kind: "how-to", at: /(?:^|[/-])how-(?:to|long|much|do|does)(?:-|\/|$)/ },
  {
    // A leading superlative, then at most two filler words from a closed list
    // (local, rated, licensed, affordable, certified), then a trade word. Not
    // under /areas/. "1-hour-plumbing", "top-coat-roofing" and "top-soil-delivery"
    // are services, because the word after the superlative is not a filler or a trade.
    kind: "best, top or number one",
    at: /^\/(?!areas\/)(?:best|top|number-1|no-1|1)-(?:(?:local|rated|licensed|affordable|certified)-){0,2}(?:roofers?|roofing|plumbers?|plumbing|electricians?|hvac|contractors?|mechanics?|locksmiths?|companies|company|drain-cleaning)(?:-|\/|$)/,
  },
  { kind: "reviews address", at: /^\/(?:customer-)?reviews?(?:\/|$)|(?:^|-)near-me-reviews(?:-|\/|$)/ },
  { kind: "insurance claim", at: /insurance-claims?(?:-|\/|$)/ },
  { kind: "Spanish as its own page", at: /^\/(?:es|espanol|spanish)(?:\/|-|$)|(?:^|-)in-spanish(?:-|\/|$)/ },
  { kind: "DIY or part lookup", at: /(?:^|[/-])(?:diy|baking-soda|lockout-kit|mechanic-in-a-bottle)(?:-|\/|$)/ },
];

export function unpublishedQueryKind(path: string): string | null {
  if (isCorePage(path) || isReservedPath(path)) return null;
  return UNPUBLISHED_QUERIES.find((q) => q.at.test(path.toLowerCase()))?.kind ?? null;
}

const NO_LANDINGS: ReadonlySet<string> = new Set();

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
    if (isReservedPath(page.path)) return false;
    if (isCorePage(page.path)) return true;
    // Issue #487, ranks 51 to 66: no page, so none is written.
    if (unpublishedQueryKind(page.path) !== null) return false;
    const serviceMatches = matchingIndexes(page, services);
    if (!allowedByOwnerOrder(serviceMatches, caps.servicePages)) return false;
    // Issue #478 (T7): a town page is one whose path names a town (`townIndexes`).
    const townMatches = townIndexes(page, towns);
    if (!allowedByOwnerOrder(townMatches, caps.townPages)) return false;
    return true;
  });
  return pages.length > 0 ? { ...plan, pages } : plan;
}

export function pageCapViolations(
  pages: readonly PageIdentity[],
  facts: BusinessFacts,
  tier?: string | null,
  /** The paths the command-service added as ad landing pages. Honoured on Command only. */
  landingPaths: ReadonlySet<string> = NO_LANDINGS,
): PageCapViolation[] {
  const caps = pageCapsForTier(tier);
  const services = facts.services.map((service) => service.name);
  const towns = facts.serviceArea;
  const violations: PageCapViolation[] = [];
  const servicePages: PageIdentity[] = [];
  const townPages: PageIdentity[] = [];
  for (const page of pages) {
    if (isCorePage(page.path)) continue;
    const landing = tier === "command" && landingPaths.has(page.path);
    if (isReservedPath(page.path) && !landing) {
      violations.push({ kind: "reserved", path: page.path, cap: 0, matched: [] });
    }
    // Issue #487: a town page's title carries the business name, which may name a service.
    const serviceMatches = townOfPath(page.path, towns) === undefined ? matchingIndexes(page, services) : [];
    if (serviceMatches.length > 0) {
      // Issue #497: an ad landing page is not a service page either, so it takes none of the service slots.
      if (!landing) servicePages.push(page);
      if (!allowedByOwnerOrder(serviceMatches, caps.servicePages)) {
        violations.push({ kind: "service", path: page.path, cap: caps.servicePages, matched: matchedNames(serviceMatches, services) });
      }
    }
    const townMatches = townIndexes(page, towns);
    if (townMatches.length > 0) {
      // Issue #493: an ad landing page is not a town page, so it takes none of the town slots.
      if (!landing) townPages.push(page);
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
 * The pages the city page gate judges: their path names a confirmed
 * service-area town, whatever the title says (issue #478, T7). Core pages
 * never are, and neither is anything under `/go/`: a real ad landing page is
 * noindex and out of the menu, and any other page there is refused as reserved
 * by `pageCapViolations` (issue #493).
 */
export function townPagesOf(pages: readonly PageIdentity[], facts: BusinessFacts): TownPage[] {
  const out: TownPage[] = [];
  for (const page of pages) {
    if (isCorePage(page.path) || isReservedPath(page.path)) continue;
    const towns = matchedNames(townIndexes(page, facts.serviceArea), facts.serviceArea);
    if (towns[0] !== undefined) out.push({ path: page.path, town: towns[0] });
  }
  return out;
}


/**
 * The city page gate on the publish path (issue #478, T8): every town page,
 * judged by `canPublishCityPage`. Issue #487: the evidence is the town's own
 * entry on the confirmed record, and it counts only when the page actually
 * carries it, so a page with the town's name swapped in still fails. No facts
 * field holds a town photo, so a town page passes on its review.
 * Every plan page is reachable from site navigation (town pages from the
 * footer's service area list), so `linkedFromNav` is true for them.
 */
export function cityPageGateFailures(pages: readonly PageIdentity[], facts: BusinessFacts): Array<TownPage & { missing: string[] }> {
  return townPagesOf(pages, facts)
    .map((page) => ({ ...page, missing: canPublishCityPage(cityPageInputs(pages, facts, page)).missing }))
    .filter((page) => page.missing.length > 0);
}

function cityPageInputs(pages: readonly PageIdentity[], facts: BusinessFacts, page: TownPage): CityPageInputs {
  const evidence = townOfPath(page.path, facts.serviceArea) === undefined ? null : usableTownEvidence(facts, page.town);
  const sections = (pages.find((p) => p.path === page.path)?.sections ?? []).flatMap((s) => (typeof s === "string" ? [] : [s]));
  const carries = (text: string) => sections.some((s) => s.body === text);
  return {
    city: page.town,
    ...(evidence && carries(evidence.job) ? { localJob: evidence.job } : {}),
    ...(evidence && sections.some((s) => s.kind === "reviews") ? { localReview: true } : {}),
    ...(evidence && carries(evidence.detail) ? { localDetail: evidence.detail } : {}),
    linkedFromNav: true,
  };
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
