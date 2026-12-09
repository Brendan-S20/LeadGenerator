import { unrecordedLicenseNumbers, unsupportedOffers, type FactsForOffers, type OfferClaimId } from "@/lib/industry/offers";
import type { BusinessFacts, ClaimsContract, SitePage } from "@/lib/schemas/site";
import { fixProse, fixSectionCopy, type CopyChange } from "./copy-walk";
import { HEAD_MIN } from "./repayment-period";

/**
 * #520 third run (2026-12-09, row 8653ca23): the model wrote "Sam Brennan has
 * been in the trade for 28 years and holds Michigan Residential Builder
 * license SAMPLE-0000." on /siding, with no yearFounded and no such licence
 * number on record. The prompt already forbids it (FACT_DISCIPLINE,
 * OFFER_RULE); the model wrote it anyway, and the gate blocked the run.
 *
 * Before the gate, a sentence (or list entry, claim or trust signal) that the
 * gate's own checks read as a fact about the business with nothing on record
 * behind it is removed whole: years in business or experience, a founding
 * year, a licence, certification, insurance or bond, ownership, generations,
 * an award or a rank, and a licence number that equals none on record. The
 * sentence goes, so any number in it goes with it. Nothing is rewritten or
 * added; a field that would be left empty is kept for the gate. An FAQ
 * answer is never cut down, since a leftover "Yes." still answers the
 * question: the entry goes whole, or stays for the gate. Any other item keeps
 * its title and loses only the sentence. The gate's
 * checks are unchanged. Offers (free, 24/7, financing and the rest) are left
 * to the gate and to their own fixes. Each removal is reported as a warning.
 */
export const BUSINESS_FACT_CLAIMS: ReadonlySet<OfferClaimId> = new Set<OfferClaimId>([
  "tenure",
  "licensed",
  "certified",
  "licensed_title",
  "insured",
  "bonded",
  "family_owned",
  "generations",
  "locally_owned",
  "independently_owned",
  "veteran_owned",
  "woman_owned",
  "minority_owned",
  "award",
  "rank",
]);

export interface FactDrop {
  readonly path: string;
  readonly where: string;
  readonly text: string;
}

export function unsupportedFactIn(text: string, facts: BusinessFacts, financingSection: boolean, claimsContract: ClaimsContract): boolean {
  if (unrecordedLicenseNumbers(text, facts).length > 0) return true;
  return unsupportedOffers(text, facts as FactsForOffers, undefined, { financingSection, claimsContract }).some((h) => BUSINESS_FACT_CLAIMS.has(h.claim));
}

export function dropUnsupportedFacts(
  pages: readonly SitePage[],
  facts: BusinessFacts,
  claimsContract: ClaimsContract = 1,
): { pages: SitePage[]; dropped: FactDrop[] } {
  const dropped: FactDrop[] = [];
  const note = (path: string, where: string) => (c: CopyChange) => dropped.push({ path, where, text: c.from.slice(0, 200) });
  const out = pages.map((page) => {
    let pageChanged = false;
    const sections = page.sections.map((section) => {
      const fin = section.kind === "financing";
      const r = fixSectionCopy(section, (t) => (unsupportedFactIn(t, facts, fin, claimsContract) ? null : undefined), { answers: "whole" });
      if (r.changes.length === 0) return section;
      r.changes.forEach(note(page.path, section.kind));
      pageChanged = true;
      return r.section;
    });
    const head: Partial<Pick<SitePage, "title" | "metaDescription">> = {};
    for (const field of ["title", "metaDescription"] as const) {
      const changes: CopyChange[] = [];
      const next = fixProse(page[field], (t) => (unsupportedFactIn(t, facts, false, claimsContract) ? null : undefined), changes);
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
