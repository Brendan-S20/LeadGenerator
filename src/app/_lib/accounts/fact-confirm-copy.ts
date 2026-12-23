import type { FreeOfferKind } from "@/lib/industry/offers";
import type { PracticeArea } from "@/lib/schemas/site";
import type { ConfirmableFactKey } from "@/app/_lib/sites/attestations";

/**
 * Every customer-facing string of the confirm step (L10-kk2), in one module.
 *
 * APPROVED. Growth drafted this text in sprint kk22 and the compliance office
 * approved it, string by string, in docs/03 "Ruling 2026-09-30 (sprint kk22):
 * KK6 confirm-step copy". `./fact-confirm-copy.test.ts` pins every string
 * character for character. A change to any of them goes back to the office
 * first, and the pin changes in the same commit as the ruling that allows it.
 *
 * The step renders only while `FACT_CONFIRM_STEP_ENABLED` is true. That flag
 * stays false until the ruling's other conditions hold (KK6-F2, F4, F5 and
 * KK22-T1). Nothing here is imported by the landing page or any page that
 * serves with the flag off.
 */
export const FACT_CONFIRM_COPY_STATUS = "approved" as "placeholder_pending_growth_and_compliance" | "approved";

/** Approved kk22. The step's heading. */
export const FACTS_STEP_HEADING = "Check the facts your site is built from";

/**
 * Approved kk22. Under the heading. "Built from", not "says": the step lists
 * the record whose digest the served site was built from, and not every fact is
 * printed on a page (a legal name may not be).
 */
export const FACTS_STEP_INTRO =
  "Your site is built from these facts about your business. Check each one before you pick a plan. If one is wrong, tell us below.";

/**
 * Approved kk22 (KK6-F1). The checkbox the owner ticks to confirm. Recorded
 * verbatim on every `fact_attestations` row the confirmation writes, so a
 * change here is a new wording, reviewed by the office as a new version, and
 * old rows keep the words their owner saw. An attestation of truth in the
 * owner's own voice, with no verb addressed to us, so it cannot be read as
 * permission to act for the owner (INV-1).
 */
export const FACTS_ATTEST_LABEL = "I checked every fact above. Each one is true for my business today.";

/** Approved kk22. The confirm button. Title case, like the funnel's other buttons. */
export const FACTS_CONFIRM_BUTTON = "Confirm These Facts";

/** Approved kk22. The disclosure that opens the report form. */
export const FACTS_REPORT_SUMMARY = "Something here is wrong";

/** Approved kk22. The report form's list of facts. */
export const FACTS_REPORT_FIELDS_LEGEND = "Which facts are wrong?";

/** Approved kk22. The note's label. */
export const FACTS_REPORT_NOTE_LABEL = "What should it say?";

/**
 * Approved kk22, as rewritten by the office. Under the note. The note itself
 * is never shown: it is stored for the operator in `fact_corrections`, which
 * no generation, prompt or render path reads (KK22-T1 fences that). A value
 * the operator corrects from it does reach the site, so the line says only
 * that the note is not shown.
 */
export const FACTS_REPORT_NOTE_HELP = "Your note comes to us. It is not shown on your site.";

/** Approved kk22. The report button. */
export const FACTS_REPORT_BUTTON = "Send This to Us";

/** Approved kk22. After a confirmation, `{date}` the day it was recorded. */
export function factsConfirmedLine(date: string): string {
  return `You confirmed these facts on ${date}.`;
}

/**
 * Approved kk22, as rewritten by the office. While a report is open. It
 * states the state and makes no commitment: resolution is an operator CLI act
 * that nothing forces, and no email tells the owner it happened.
 */
export const FACTS_HELD_LINE =
  "You told us a fact is wrong. Plans stay closed while your report is open. When it is closed, this page asks you to check the facts again.";

/**
 * Approved kk22. When the step cannot show what the site states: no built
 * site, a site built from other facts than the record's, or a store that
 * cannot be read. One line for every reason, and it promises nothing.
 */
export const FACTS_UNAVAILABLE_LINE = "We can't show you your business facts right now. Plans stay closed until we can. Check back later.";

/** Approved kk22. Above the plans while the step waits for a confirmation. */
export const FACTS_PLANS_WAIT_LINE = "Plans open when you confirm the facts on My site.";

/** Approved kk22. After a report is saved. A report may name facts and carry no note, so it says "report". */
export const FACTS_REPORTED_LINE = "Thanks. We got your report.";

/**
 * Approved kk22 (`facts_held` as rewritten by the office). The error lines,
 * keyed by the `?error=` code the actions redirect with. They render at the
 * top of the page, above the step, so none says "above" or "below".
 */
export const FACTS_ERROR_LINES = {
  facts_unconfirmed: "Confirm your business facts before you pick a plan.",
  facts_held: "You told us a fact is wrong. Plans stay closed while your report is open.",
  facts_unavailable: FACTS_UNAVAILABLE_LINE,
  facts_changed: "Your business facts changed after you opened this page. Check them again.",
  facts_not_attested: "Tick the box if every fact is true. If one is wrong, tell us.",
  facts_report_empty: "Pick the fact that is wrong, or write what it should say.",
  facts_report_invalid: "We couldn't save your report. Try again.",
} as const;

export type FactsErrorCode = keyof typeof FACTS_ERROR_LINES;

/**
 * Approved kk22 (`warranty` as rewritten by the office: ADR-0026 decision 1
 * and KK21-G1 rest on the form labeling the field "Warranty or guarantee").
 * The label of each fact on the step.
 */
export const FACT_LABELS: Readonly<Record<ConfirmableFactKey, string>> = {
  displayName: "Business name",
  legalName: "Legal name",
  phone: "Phone",
  email: "Email",
  street: "Street address",
  city: "Town or city",
  region: "State",
  postalCode: "ZIP code",
  serviceArea: "Areas you serve",
  hours: "Hours",
  services: "Services",
  description: "What you do",
  yearFounded: "Year started",
  licenses: "Licenses",
  insuranceLiability: "Liability insurance",
  certifications: "Certifications",
  warranty: "Warranty or guarantee",
  financing: "Financing",
  responsePromise: "How fast you respond",
  freeOffers: "Free offers",
  acceptsTexts: "Text messages",
  diagnosticFee: "Diagnostic fee",
  jobsCompleted: "Jobs completed",
  priceRanges: "Prices",
  priceDrivers: "What changes the price",
  differentiators: "What sets you apart",
  methodology: "How you work",
  people: "People",
  brands: "Brands",
  insuranceAccepted: "Insurance plans you take",
  specialties: "Specialties",
  gallery: "Past jobs",
  // Approved kk27 item 1. No explanatory line: one would tell a held business which answer opens plans.
  practiceArea: "Type of business",
  townEvidence: "Town page entries",
};

/** Approved kk27 item 1. The practice area's value on the step, one per area. */
export const PRACTICE_AREA_LABELS: Readonly<Record<PracticeArea, string>> = {
  law: "Law",
  accounting: "Accounting",
  bookkeeping: "Bookkeeping",
  insurance: "Insurance",
  financial_advice: "Financial advice",
  consulting: "Consulting",
};

/** Approved kk22. Each free offer's name on the step; its terms follow it. */
export const FREE_OFFER_LABELS: Readonly<Record<FreeOfferKind, string>> = {
  estimate: "Free estimate",
  consultation: "Free consultation",
  inspection: "Free inspection",
  diagnostic: "Free diagnostic",
  second_opinion: "Free second opinion",
  service_call: "Free service call",
};

/**
 * Approved kk22. The line for `acceptsTexts: true` (a false value states
 * nothing and is not shown). It says the whole fact the schema defines, so the
 * owner attests to both halves.
 */
export const FACTS_ACCEPTS_TEXTS_LINE = "Yes. Your phone number takes texts, and a person answers them.";

/** Plain day names for the hours rows, Monday first. Not wording that needs a ruling, listed for completeness. */
export const DAY_NAMES: Readonly<Record<string, string>> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/**
 * ADR-0041 (docs/03 INV-9, ruled 2026-10-29, Option 1): the step when an
 * operator updated a paid owner's facts and an unpublished draft of the site
 * was built from them. The owner confirms against the draft; the live site
 * keeps the facts they confirmed before until then. APPROVED as written by
 * the compliance office (Brendan via Leadership, 2026-10-29, on PR #119). A
 * change to any of them goes back to the office first. The attestation stays
 * `FACTS_ATTEST_LABEL`, word for word.
 */
export const FACT_DRAFT_COPY_STATUS = "approved" as "pending_compliance_review" | "approved";

/** The step's heading while a draft waits. */
export const FACTS_DRAFT_HEADING = "Check your updated facts";

/** Under the heading while a draft waits. */
export const FACTS_DRAFT_INTRO =
  "We updated your business facts. Your live site has not changed. It shows the facts you confirmed before until you confirm these. When you confirm, the new version of your site goes live.";

/**
 * Issue #520: heading and intro when the draft was rebuilt from the very facts
 * the live site already states (nothing was updated). PENDING compliance
 * review: needs SIC/Brendan's OK before merge, like any copy change here.
 */
export const FACTS_REBUILD_DRAFT_HEADING = "Check your business facts";
export const FACTS_REBUILD_DRAFT_INTRO =
  "Your site was rebuilt with the facts you have on record. Your live site has not changed. When you confirm, the new version of your site goes live.";

/** The confirm button while a draft waits. */
export const FACTS_DRAFT_CONFIRM_BUTTON = "Confirm and Publish";

/** Confirmed, and the draft did not go live yet. */
export const FACTS_DRAFT_PUBLISH_LINE = "You confirmed these facts. The new version of your site is not live yet.";

/** The button that tries the publish again. */
export const FACTS_DRAFT_PUBLISH_BUTTON = "Publish the New Version";

/** After a confirmation that put the draft live (`?facts=published`). */
export const FACTS_DRAFT_PUBLISHED_LINE = "Your site now shows the facts you confirmed.";

/** After a confirmation whose publish did not land (`?facts=publish_waiting`). */
export const FACTS_DRAFT_WAITING_LINE =
  "You confirmed these facts. The new version did not go live, so your site still shows your earlier facts. Try again later.";
