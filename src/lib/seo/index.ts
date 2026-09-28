import type { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";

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

/** Bound page count to the territory actually served, not to the keyword list. */
export function cityPageCap(serviceArea: string[]): number {
  return Math.min(serviceArea.length, 15);
}

export function planSeoSummary(plan: SitePlan, facts: BusinessFacts) {
  const servicePages = plan.pages.filter((p) => p.path !== "/" && !/contact|about/.test(p.path)).length;
  return {
    servicePages,
    serviceCount: facts.services.length,
    cityPageCap: cityPageCap(facts.serviceArea),
    note:
      servicePages < facts.services.length
        ? "A dedicated page per service is the best supported on-site factor. Some services have no page."
        : "Every confirmed service has its own page.",
  };
}
