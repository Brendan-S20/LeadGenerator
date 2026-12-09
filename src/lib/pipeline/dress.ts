import { Section, type BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { theme } from "@/lib/design/themes";
import type { PackId } from "@/lib/industry/packs";
import { localBusinessType } from "@/lib/seo";
import { distinctPlaces, normalizeState, stateName } from "@/lib/geo/us-states";
import { isServicePagePath } from "./qa";

/**
 * Stage 5, DRESS. Everything that is not words: structured data, image slots,
 * and the theme tokens the renderer reads.
 *
 * Imagery is deliberately not generated here yet. Until an image provider is
 * wired, slots resolve to a typographic panel rather than a stock photo of
 * somebody else's house. A generic stock photo on a local contractor's site is
 * worse than no photo: the visitor is trying to work out whether these are real
 * people who will show up.
 */

/* -------------------------------------------------------------------------- */
/* Page composition: the parts of a page no model decides                     */
/* -------------------------------------------------------------------------- */

/**
 * The standard close, for a page WRITE left without one. Ruling 5 of the
 * 2026-09-26 audit decisions: the contact page ends with a closing call to
 * action like every other page.
 *
 * Composed here from the confirmed record, never asked of a model, so it works
 * on every stored WRITE output with no re-record, and it states nothing the
 * record does not: the heading promises nothing about who answers or when, and
 * the one action dials `business_facts.phone`, the same number the QA gate
 * holds every tel: link to. Without a phone there is no honest action to close
 * on, so nothing is appended and the page renders as written.
 */
export const STANDARD_CLOSE_HEADING = "Call when you are ready";

function telHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `tel:+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `tel:+${digits}`;
  return null;
}

export function standardClose(facts: BusinessFacts): Section | null {
  if (!facts.phone) return null;
  const href = telHref(facts.phone);
  if (!href) return null;
  const label = `Call ${facts.phone.trim()}`;
  return Section.parse({
    kind: "cta",
    heading: STANDARD_CLOSE_HEADING,
    actions: [{ label: label.length <= 40 ? label : "Call us", href, kind: "call" }],
  });
}

/**
 * Every page ends on a close. A page whose WRITE output carries no `cta`
 * section gets the standard close appended; a page that has one keeps the
 * model's, untouched. Nothing is reordered.
 */
export function closeEveryPage(pages: SitePage[], facts: BusinessFacts): SitePage[] {
  const close = standardClose(facts);
  if (!close) return pages;
  return pages.map((page) => {
    if (page.sections.some((s) => s.kind === "cta")) return page;
    if (page.sections.length >= 14) return page;
    return { ...page, sections: [...page.sections, { ...close, actions: close.actions.map((a) => ({ ...a })) }] };
  });
}

/**
 * The reviews band heading on a service page. Ruling 8 of the 2026-09-26
 * audit decisions.
 *
 * A reviews band is filled from the site-wide proof feed at render time
 * (ruling 2026-09-21b, 10l), and WRITE never sees that feed. So a heading
 * WRITE gives the band is a claim about reviews it has not read, and on a
 * service page it is scoped to that service ("Repairs we did") over reviews
 * that are about gutters and replacements too. The heading is therefore set
 * here to one that is true of any mix: the section's content was never the
 * model's, and neither is its label. The eyebrow, where WRITE gave one, is set
 * to "Reviews" for the same reason. Home, about and contact keep what WRITE
 * wrote; ruling 8 names service pages.
 *
 * This overrides model-written text in exactly two fields of exactly one
 * section kind, and adds none: no fact, no number, no review content.
 */
export function neutralReviewsHeading(packId: PackId): string {
  if (packId === "medical_dental") return "What patients say";
  if (packId === "professional_b2b") return "What clients say";
  return "What customers say";
}

export function neutralServiceReviews(pages: SitePage[], packId: PackId): SitePage[] {
  const heading = neutralReviewsHeading(packId);
  return pages.map((page) => {
    if (!isServicePagePath(page.path)) return page;
    if (!page.sections.some((s) => s.kind === "reviews")) return page;
    return {
      ...page,
      sections: page.sections.map((s) =>
        s.kind === "reviews" ? { ...s, heading, ...(s.eyebrow !== undefined ? { eyebrow: "Reviews" } : {}) } : s,
      ),
    };
  });
}

/**
 * DRESS's page composition, applied to WRITE's output before the QA gate
 * sees it, so the gate judges and the store keeps exactly what renders.
 */
export function composePages(pages: SitePage[], facts: BusinessFacts, plan: SitePlan): SitePage[] {
  return closeEveryPage(neutralServiceReviews(pages, plan.pack), facts);
}

export interface ImageSlot {
  id: string;
  prompt: string;
  alt: string;
  status: "pending";
}

/**
 * Where the business is, from its own facts: "in Tulsa, Oklahoma", "in
 * Tulsa", "in Oklahoma", or "in their town" when the facts name neither.
 * Never a default state (issue #35).
 */
export function placePhrase(facts: Pick<BusinessFacts, "city" | "region">): string {
  const city = facts.city?.trim() || null;
  const code = normalizeState(facts.region);
  const state = code ? stateName(code) : facts.region?.trim() || null;
  if (city && state) return `in ${city}, ${state}`;
  if (city) return `in ${city}`;
  if (state) return `in ${state}`;
  return "in their town";
}

export function collectImageSlots(pages: SitePage[], facts: BusinessFacts): ImageSlot[] {
  const slots: ImageSlot[] = [];
  for (const page of pages) {
    for (const section of page.sections) {
      if (!section.imageSlot) continue;
      slots.push({
        id: section.imageSlot,
        prompt: `Photograph for a ${facts.services[0]?.name ?? "local service"} business ${placePhrase(facts)}, section: ${section.kind}`,
        alt: `${section.heading}, ${facts.displayName}`,
        status: "pending",
      });
    }
  }
  return slots;
}

/**
 * The type each pack may assert with no further evidence. Each names the
 * category the pack is, never a trade, a licence or a credential. auto_marine
 * gets plain LocalBusiness because the pack spans both cars and boats, so
 * neither AutomotiveBusiness nor AutoRepair is true of every business in it.
 */
const PACK_GENERIC_TYPE: Record<PackId, string> = {
  trades_emergency: "HomeAndConstructionBusiness",
  trades_replacement: "HomeAndConstructionBusiness",
  showroom_retail: "Store",
  auto_marine: "LocalBusiness",
  professional_b2b: "ProfessionalService",
  medical_dental: "MedicalBusiness",
  apparel_print: "Store",
};

/**
 * A trade subtype says what the business does ("Dentist" is a claim a dental
 * board cares about), so it is only asserted when the confirmed primary
 * service names that trade as a whole word, and only in a pack where the
 * trade belongs. `localBusinessType` matches substrings, which reads
 * "Residential siding" as a dentist, "Lawn care" as a law firm and "Basement
 * waterproofing" as a roofer; this table is what stops those reaching a page.
 */
const TRADE_SUBTYPE: Record<string, { packs: readonly PackId[]; evidence: RegExp }> = {
  Plumber: { packs: ["trades_emergency", "trades_replacement"], evidence: /\bplumb(?:er|ers|ing)?\b/i },
  Electrician: { packs: ["trades_emergency", "trades_replacement"], evidence: /\belectric(?:al|ian|ians)\b/i },
  HVACBusiness: { packs: ["trades_emergency", "trades_replacement"], evidence: /\b(?:hvac|heating|cooling|furnaces?)\b/i },
  RoofingContractor: { packs: ["trades_emergency", "trades_replacement"], evidence: /\broof(?:s|ing|er|ers)?\b/i },
  Dentist: { packs: ["medical_dental"], evidence: /\bdent(?:al|ist|ists|istry)\b/i },
  LegalService: { packs: ["professional_b2b"], evidence: /\b(?:law|legal|attorneys?|lawyers?)\b/i },
  AutoRepair: {
    packs: ["auto_marine"],
    evidence: /\b(?:auto|autos|automotive|cars?|trucks?|transmissions?|brakes?|collision|oil changes?)\b/i,
  },
};

/**
 * The schema.org `@type` for this business. docs/08 section 3 [G]: the
 * correct subtype, not bare LocalBusiness. INV-9: a subtype is a statement
 * about the business, so `localBusinessType`'s pick is kept only when the
 * confirmed record backs it; otherwise the pack's category type. Every value
 * this returns is a LocalBusiness descendant in the schema.org vocabulary
 * (pinned in dress.test.ts).
 */
export function schemaOrgBusinessType(facts: BusinessFacts, packId: PackId): string {
  const generic = PACK_GENERIC_TYPE[packId];
  const primary = facts.services[0]?.name;
  const backed = (type: string): boolean => {
    if (type === generic) return true;
    const rule = TRADE_SUBTYPE[type];
    return rule !== undefined && primary !== undefined && rule.packs.includes(packId) && rule.evidence.test(primary);
  };
  /* The service-driven pick first, then the pack's own subtype on the same
     evidence ("Independent auto repair" reads as a dentist to the first and
     as AutoRepair to the second), then the category. */
  for (const type of [localBusinessType(packId, primary), localBusinessType(packId)]) if (backed(type)) return type;
  return generic;
}

/**
 * schema.org LocalBusiness, built only from confirmed facts. Search engines
 * treat this as an assertion by the business, so INV-9 applies here exactly as
 * it applies to body copy. With `packId`, the type is the subtype
 * `schemaOrgBusinessType` backs; without it, plain LocalBusiness as before.
 */
export function localBusinessJsonLd(facts: BusinessFacts, siteUrl: string, packId?: PackId): Record<string, unknown> {
  const json: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": packId ? schemaOrgBusinessType(facts, packId) : "LocalBusiness",
    name: facts.displayName,
    legalName: facts.legalName,
    url: siteUrl,
  };
  if (facts.phone) json.telephone = facts.phone;
  if (facts.email) json.email = facts.email;
  if (facts.street || facts.city) {
    json.address = {
      "@type": "PostalAddress",
      streetAddress: facts.street,
      addressLocality: facts.city,
      addressRegion: facts.region,
      postalCode: facts.postalCode,
      addressCountry: "US",
    };
  }
  if (facts.serviceArea.length > 0) {
    json.areaServed = distinctPlaces(facts.serviceArea).map((a) => ({ "@type": "Place", name: a }));
  }
  if (facts.yearFounded) json.foundingDate = String(facts.yearFounded);
  if (facts.services.length > 0) {
    json.makesOffer = facts.services.map((s) => ({
      "@type": "Offer",
      itemOffered: { "@type": "Service", name: s.name, description: s.description },
    }));
  }
  return json;
}

export function themeTokens(plan: SitePlan): Record<string, string> {
  const t = theme(plan.theme);
  return {
    "--surface": t.color.surface,
    "--surface-alt": t.color.surfaceAlt,
    "--ink": t.color.ink,
    "--ink-muted": t.color.inkMuted,
    "--accent": t.color.accent,
    "--accent-ink": t.color.accentInk,
    "--line": t.color.line,
  };
}
