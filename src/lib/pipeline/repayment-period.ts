import { scheduleOnRecord, unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { CONDITIONAL } from "./pre-gate";
import { fixProse, fixSectionCopy, type CopyChange } from "./copy-walk";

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

/** The schema minimums: a cut that would go under one is not made. */
export const HEAD_MIN = { title: 1, metaDescription: 50 } as const;

export function dropRepaymentPeriods(pages: readonly SitePage[], facts: BusinessFacts): { pages: SitePage[]; dropped: PeriodDrop[] } {
  const record = facts as FactsForOffers;
  const terms = facts.financing ?? "";
  const plain = UP_TO.test(terms) && !CONDITIONAL.test(terms) && (terms.match(/%/g) ?? []).length <= 1;
  if (!plain || scheduleOnRecord(record)) return { pages: [...pages], dropped: [] };
  const dropped: PeriodDrop[] = [];
  const note = (path: string, kind: string) => (c: CopyChange) => dropped.push({ path, kind, from: c.from.slice(0, 200), to: c.to?.slice(0, 200) ?? null });
  // #520 third run: every field the gate reads (claims included), through the gate's own walk.
  const out = pages.map((page) => {
    let pageChanged = false;
    const sections = page.sections.map((section) => {
      const fin = section.kind === "financing";
      const r = fixSectionCopy(section, (t) => cut(t, record, fin));
      if (r.changes.length === 0) return section;
      r.changes.forEach(note(page.path, section.kind));
      pageChanged = true;
      return r.section;
    });
    // The title and meta description are read by the gate too, outside any financing section.
    const head: Partial<Pick<SitePage, "title" | "metaDescription">> = {};
    for (const field of ["title", "metaDescription"] as const) {
      const changes: CopyChange[] = [];
      const next = fixProse(page[field], (t) => cut(t, record, false), changes);
      if (next !== null && next !== page[field] && next.length >= HEAD_MIN[field]) {
        head[field] = next;
        changes.forEach(note(page.path, field));
        pageChanged = true;
      }
    }
    return pageChanged ? { ...page, ...head, sections } : page;
  });
  return { pages: out, dropped };
}
