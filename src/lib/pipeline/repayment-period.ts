import { scheduleOnRecord, unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { CONDITIONAL } from "./pre-gate";

/**
 * #520 v4 run (2026-12-08): the model wrote the record's own "up to 84
 * months" into financing copy. A period of repayment is a 12 CFR
 * 1026.24(d)(1) triggering term, and with no payment schedule on record the
 * gate blocks it (INV-9/INV-13, KK18-F1b): "Drop the phrase; never add a
 * fact to keep it." This cuts only that phrase, before the gate, and only when:
 * - the record states a plain "up to N months/years" with no payment schedule,
 *   no promotional or conditional terms and at most one rate;
 * - the text is financing copy (a financing section, or a sentence with a
 *   credit word), is not itself promotional or conditional, and the gate's own
 *   offer check flags it as a repayment period;
 * - the cut clears that flag and leaves no field empty.
 * Otherwise the text is kept and the gate judges it as before. Nothing is
 * added; the APR, down payment and every other clause stay. Each cut is
 * reported so run.ts can log it as a warning.
 */
const UP_TO = /up to\s+\d+\s*(?:-\s*)?(?:months?|years?)(?:\s+to pay)?/i;
// Only a clause that stands alone: its own comma clause, hung directly off "APR", or the whole unit. Any other shape is kept for the gate.
const CUT = new RegExp(`(?:,\\s*|(?<=\\bAPR)\\s+(?:for\\s+|with\\s+)?)${UP_TO.source}(?=\\s*(?:,|[.!?]?$|and\\b))|^${UP_TO.source}(?=[.!?]?$)`, "gi");
const CREDIT = /\b(?:apr|financ\w*|loans?|credit|lenders?|pay|payments?|monthly)\b/i;

export interface PeriodDrop {
  readonly path: string;
  readonly kind: string;
  readonly from: string;
  readonly to: string | null;
}

function flagged(text: string, facts: FactsForOffers, financingSection: boolean): boolean {
  return unsupportedOffers(text, facts, undefined, { financingSection }).some(
    (h) => h.claim === "financing_terms" && (UP_TO.test(h.match) || /\d+\s*(?:months?|years?)/i.test(h.match) || /period of repayment/.test(h.needs)),
  );
}

/** The unit with the period phrase cut, `null` to remove the whole unit, or `undefined` to keep it unchanged. */
function cut(text: string, facts: FactsForOffers, fin: boolean): string | null | undefined {
  if (!UP_TO.test(text) || CONDITIONAL.test(text) || /\bno payments?\b/i.test(text) || (!fin && !CREDIT.test(text))) return undefined;
  if (!flagged(text, facts, fin)) return undefined;
  const rest = text.replace(CUT, "").replace(/\s+([,.!?])/g, "$1").replace(/^[\s,]+/, "").trim();
  if (!/[a-z]{2}/i.test(rest.replace(/^(?:to pay|financing|available)[.!]?$/i, ""))) return null;
  if (flagged(rest, facts, fin)) return undefined;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim() !== "");
}

export function dropRepaymentPeriods(pages: readonly SitePage[], facts: BusinessFacts): { pages: SitePage[]; dropped: PeriodDrop[] } {
  const record = facts as FactsForOffers;
  const terms = facts.financing ?? "";
  const plain = UP_TO.test(terms) && !CONDITIONAL.test(terms) && (terms.match(/%/g) ?? []).length <= 1;
  if (!plain || scheduleOnRecord(record)) return { pages: [...pages], dropped: [] };
  const dropped: PeriodDrop[] = [];
  const out = pages.map((page) => {
    let pageChanged = false;
    const sections = page.sections.map((section) => {
      const fin = section.kind === "financing";
      const note = (from: string, to: string | null) => dropped.push({ path: page.path, kind: section.kind, from: from.slice(0, 200), to: to?.slice(0, 200) ?? null });
      // Prose (body, item text): cut inside a sentence; remove a whole sentence only when others remain.
      const prose = (t: string | undefined) => {
        if (!t) return t;
        const all = sentences(t);
        const next = all.map((s) => {
          const r = cut(s, record, fin);
          return r === undefined ? s : r;
        });
        if (next.every((s, i) => s === all[i])) return t;
        const kept = next.filter((s): s is string => s !== null);
        if (kept.length === 0) return t;
        all.forEach((s, i) => s !== next[i] && note(s, next[i]!));
        return kept.join(" ");
      };
      // List entries: cut inside an entry, or remove the entry when nothing else is left of it and the list keeps one.
      const list = (xs: readonly string[]) => {
        const next = xs.map((x) => {
          const r = cut(x, record, fin);
          return r === undefined ? x : r;
        });
        const kept = next.filter((x): x is string => x !== null);
        if (kept.length === 0 && xs.length > 0) return [...xs];
        xs.forEach((x, i) => x !== next[i] && note(x, next[i]!));
        return kept;
      };
      const next = {
        ...section,
        ...(section.body !== undefined ? { body: prose(section.body) } : {}),
        bullets: list(section.bullets),
        takeaways: list(section.takeaways),
        priceDrivers: list(section.priceDrivers),
        items: section.items.map((i) => (i.text ? { ...i, text: prose(i.text) } : i)),
      };
      if (JSON.stringify(next) === JSON.stringify(section)) return section;
      pageChanged = true;
      return next as typeof section;
    });
    return pageChanged ? { ...page, sections } : page;
  });
  return { pages: out, dropped };
}
