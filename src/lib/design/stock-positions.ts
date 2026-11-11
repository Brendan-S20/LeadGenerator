import type { PackId } from "@/lib/industry/packs";
import type { BusinessFacts, Section, SitePage } from "@/lib/schemas/site";
import {
  isStockSafeNeighbor,
  stockImageProblem,
  type StockImage,
  type StockSlotKind,
} from "@/lib/photos/stock";

/**
 * Where a stock photo may sit, per pack. ADR-0020 decision 2; INV-29 bounds 2
 * and 4; docs/05-design-system.md section 12.
 *
 * Placement is design data. The model never picks a position, a photo or a
 * query (ADR-0007), and nothing here reads anything a model wrote except to
 * refuse: the map is fixed, and at render a position is skipped when a
 * neighbour is missing or carries a claim.
 *
 * The neighbour rule, ADR-0020: a position sits after section `after` on page
 * `page`, and both that section and the one after it in the pack's home order
 * must be in `STOCK_SAFE_NEIGHBORS` (services, process, faq, cta). The count
 * rule: at most one band per page, on at most two pages, never before the
 * third section, so a band is never in the first viewport and never the LCP
 * element. `stock-positions.test.ts` holds every entry to all of it.
 *
 * Conservative on purpose. Each pack gets at most one position, on the home
 * page, and every one of them is the faq to cta seam, which is the one pair of
 * neighbours every pack's order ends on. Evidence for filling it at all is thin:
 * NN/g (Nielsen, "Photos as Web Content", 2010, eyetracking) measured decorative
 * imagery as ignored, and nothing measures atmosphere imagery either way. So a
 * band earns its bytes only as visual rhythm late in a long scroll, before the
 * close, which is where a long page most needs a pause. [I]
 *
 * An empty list is a valid design, and one pack has one.
 */

export interface StockPosition {
  /** Stable, unique across all packs. Carried on the placed image as `positionId`. */
  readonly id: string;
  readonly kind: StockSlotKind;
  /** The page path. Only the home page has a pack-ordered section list, so only "/" today. */
  readonly page: string;
  /** The band renders directly after the first section of this kind on the page. */
  readonly after: Section["kind"];
}

export const STOCK_POSITIONS: Record<PackId, readonly StockPosition[]> = {
  /* Home order ends process, faq, cta. process to faq is also a safe pair, but
     the process band carries the named method and its promise, and for this
     pack the promise is often a response window, which is a number beside a
     photo. faq to cta has no such plate. */
  trades_emergency: [{ id: "te-home-faq", kind: "atmosphere", page: "/", after: "faq" }],

  /* Home order ends team, faq, cta. process sits between financing and
     service_area, neither safe, so faq to cta is the only safe pair. It is also
     the furthest a band can sit from the gallery, which is this pack's proof
     and must never share a screen with a photograph that is not a real job. */
  trades_replacement: [{ id: "tr-home-faq", kind: "atmosphere", page: "/", after: "faq" }],

  /* Empty by decision, though the order offers faq to cta. This pack's
     conversion action is a physical visit ("Book a Showroom Visit"), so the
     cta band is an invitation to a place, and a photograph directly above an
     invitation to a place reads as that place, which is bound 3's premises and
     location test failed by position rather than by subject. The showroom
     photograph is the whole pitch here (docs/07); a stranger's sky beside it
     competes with the one image that matters. */
  showroom_retail: [],

  /* Home order ends booking, faq, cta. faq to cta is the only safe pair; every
     earlier seam touches team, warranty, pricing or the diagnostic policy. */
  auto_marine: [{ id: "am-home-faq", kind: "atmosphere", page: "/", after: "faq" }],

  /* Home order ends process, fees, faq, cta. process to fees is unsafe (fees is
     a price table), so faq to cta. */
  professional_b2b: [{ id: "pb-home-faq", kind: "atmosphere", page: "/", after: "faq" }],

  /* Home order ends booking, faq, cta. faq to cta is the only safe pair. On a
     phone the pack reorders insurance, financing and the trust bar to the top
     with CSS order; faq, the band and cta all keep order 0, so the band stays
     between them. */
  medical_dental: [{ id: "md-home-faq", kind: "atmosphere", page: "/", after: "faq" }],

  /* Issue #176: none. The catalog band carries the shop's own product photos,
     and a stock frame beside them reads as merchandise the shop does not sell. */
  apparel_print: [],
};

/** Never before the third section: the band's `after` section is at index 2 or later. */
export const STOCK_MIN_AFTER_INDEX = 2;
export const STOCK_MAX_PAGES = 2;

export function stockPositionsFor(pack: PackId, pagePath: string): readonly StockPosition[] {
  return STOCK_POSITIONS[pack].filter((p) => p.page === pagePath);
}

function containsWord(haystack: string, needle: string, caseSensitive: boolean): boolean {
  const n = needle.trim();
  if (n.length === 0) return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, caseSensitive ? "" : "i").test(haystack);
}

/**
 * Why a neighbouring section counts as carrying a claim, or null when it does
 * not. INV-29 bound 4: no stock photo sits beside a review, testimonial, quote,
 * person's name, licence number, certification, service-area town, job caption
 * or statistic.
 *
 * Deliberately wider than the `claims` array. A safe kind can still carry a
 * town in a heading or a count in an item's meta, and the cost of a false
 * positive is one missing photograph, while the cost of a false negative is a
 * stranger's photo beside a claim about a real business. So: any sourced claim,
 * any typed proof payload, any item meta (a price, a duration, a count), any
 * digit in the prose (a number beside a photo reads as a statistic), and any
 * town, person, licence or certification from the confirmed record.
 */
export function claimInSection(section: Section, facts: BusinessFacts): string | null {
  if (section.claims.length > 0) return "carries a sourced claim";
  if (section.signals.length > 0) return "carries trust signals";
  if (section.people.length > 0) return "names people";
  if (section.gallery.length > 0) return "carries job captions";
  if (section.prices.length > 0 || section.priceDrivers.length > 0) return "carries prices";
  if (section.items.some((i) => i.meta)) return "carries an item figure";

  const prose = [
    section.eyebrow ?? "",
    section.heading,
    section.body ?? "",
    ...section.takeaways,
    ...section.bullets,
    ...section.items.flatMap((i) => [i.title, i.text ?? ""]),
  ].join("\n");

  if (/\d/.test(prose)) return "carries a number";

  const towns = [facts.city, ...facts.serviceArea].filter((v): v is string => Boolean(v));
  if (towns.some((t) => containsWord(prose, t, false))) return "names a town";

  const names = facts.people.flatMap((p) => [p.name, ...p.name.split(/\s+/).filter((w) => w.length >= 3)]);
  if (names.some((n) => containsWord(prose, n, true))) return "names a person";

  const credentials = [
    ...facts.certifications,
    ...facts.licenses.flatMap((l) => (l.number ? [l.number] : [])),
    ...facts.people.flatMap((p) => (p.credential ? [p.credential] : [])),
  ];
  if (credentials.some((c) => containsWord(prose, c, false))) return "names a licence or certification";

  return null;
}

export interface ResolvedStockBand {
  readonly position: StockPosition;
  readonly image: StockImage;
  /** Index into `page.sections` of the section the band follows. */
  readonly afterIndex: number;
}

/**
 * The band this page draws, or null.
 *
 * The skip rule, ADR-0020 decision 2: a position renders nothing if either
 * neighbour is missing (sections are cut from the tail, so a short site loses
 * the seam), is not a safe kind, or carries a claim. It also renders nothing
 * when no image was placed for it, or the placed image fails
 * `stockImageProblem`. Nothing else on the page moves when a band is skipped:
 * the renderer inserts the band between two sections' markup and counts it as
 * no band, so the alternation, the inverted band and every section's own
 * markup are identical with and without it.
 *
 * At most one band per page: the first position that resolves wins.
 */
export function resolveStockBand(
  pack: PackId,
  page: SitePage,
  facts: BusinessFacts,
  images: readonly StockImage[] | undefined,
): ResolvedStockBand | null {
  if (!images || images.length === 0) return null;
  for (const position of stockPositionsFor(pack, page.path)) {
    const afterIndex = page.sections.findIndex((s) => s.kind === position.after);
    if (afterIndex < STOCK_MIN_AFTER_INDEX) continue;
    const before = page.sections[afterIndex];
    const next = page.sections[afterIndex + 1];
    if (!before || !next) continue;
    if (!isStockSafeNeighbor(before.kind) || !isStockSafeNeighbor(next.kind)) continue;
    if (claimInSection(before, facts) || claimInSection(next, facts)) continue;
    const image = images.find((i) => i.positionId === position.id && i.kind === position.kind);
    if (!image || stockImageProblem(image)) continue;
    return { position, image, afterIndex };
  }
  return null;
}
