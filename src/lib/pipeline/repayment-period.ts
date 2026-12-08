import { scheduleOnRecord, unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { BusinessFacts, SitePage } from "@/lib/schemas/site";

/**
 * #520 v4 run (2026-12-08): the model wrote the record's own "up to 84
 * months" into a financing section. A period of repayment is a 12 CFR
 * 1026.24(d)(1) triggering term, and with no payment schedule on record the
 * gate blocks it (INV-9/INV-13, KK18-F1b) and says "Drop the phrase; never
 * add a fact to keep it." This drops each model-written sentence or bullet
 * the gate's own offer check reads as a repayment period, before the gate.
 * Nothing is added or reworded, and with a schedule on record nothing is
 * touched. The gate's rules are unchanged and still judge the result.
 */
const PERIOD = /\b\d+\s*(?:-\s*)?(?:monthly\s+|equal\s+)?(?:months?|years?|payments)\b/i;

export interface PeriodDrop {
  readonly path: string;
  readonly kind: string;
}

function namesPeriod(text: string, facts: FactsForOffers, financingSection: boolean): boolean {
  return unsupportedOffers(text, facts, undefined, { financingSection }).some(
    (h) => h.claim === "financing_terms" && (PERIOD.test(h.match) || /period of repayment/.test(h.needs)),
  );
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim() !== "");
}

export function dropRepaymentPeriods(pages: readonly SitePage[], facts: BusinessFacts): { pages: SitePage[]; dropped: PeriodDrop[] } {
  const record = facts as FactsForOffers;
  if (scheduleOnRecord(record) || !PERIOD.test(facts.financing ?? "")) return { pages: [...pages], dropped: [] };
  const dropped: PeriodDrop[] = [];
  const out = pages.map((page) => {
    let pageChanged = false;
    const sections = page.sections.map((section) => {
      const fin = section.kind === "financing";
      const keep = (t: string) => !namesPeriod(t, record, fin);
      const prose = (t: string | undefined) => {
        if (!t) return t;
        const all = sentences(t);
        const kept = all.filter(keep);
        return kept.length === all.length ? t : kept.join(" ");
      };
      const next = {
        ...section,
        ...(section.body !== undefined ? { body: prose(section.body) } : {}),
        bullets: section.bullets.filter(keep),
        takeaways: section.takeaways.filter(keep),
        priceDrivers: section.priceDrivers.filter(keep),
        items: section.items.map((i) => (i.text ? { ...i, text: prose(i.text) } : i)),
      };
      if (JSON.stringify(next) === JSON.stringify(section)) return section;
      pageChanged = true;
      dropped.push({ path: page.path, kind: section.kind });
      return next as typeof section;
    });
    return pageChanged ? { ...page, sections } : page;
  });
  return { pages: out, dropped };
}
