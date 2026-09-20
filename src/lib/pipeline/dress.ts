import type { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { theme } from "@/lib/design/themes";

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

export interface ImageSlot {
  id: string;
  prompt: string;
  alt: string;
  status: "pending";
}

export function collectImageSlots(pages: SitePage[], facts: BusinessFacts): ImageSlot[] {
  const slots: ImageSlot[] = [];
  for (const page of pages) {
    for (const section of page.sections) {
      if (!section.imageSlot) continue;
      slots.push({
        id: section.imageSlot,
        prompt: `Photograph for a ${facts.services[0]?.name ?? "local service"} business in ${facts.city ?? "Michigan"}, section: ${section.kind}`,
        alt: `${section.heading}, ${facts.displayName}`,
        status: "pending",
      });
    }
  }
  return slots;
}

/**
 * schema.org LocalBusiness, built only from confirmed facts. Search engines
 * treat this as an assertion by the business, so INV-9 applies here exactly as
 * it applies to body copy.
 */
export function localBusinessJsonLd(facts: BusinessFacts, siteUrl: string): Record<string, unknown> {
  const json: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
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
    json.areaServed = facts.serviceArea.map((a) => ({ "@type": "Place", name: a }));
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
