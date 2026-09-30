import type { FreeOfferKind } from "@/lib/industry/offers";
import type { ConfirmableFactKey } from "@/app/_lib/sites/attestations";

/**
 * Every customer-facing string of the confirm step (L10-kk2), in one module.
 *
 * GROWTH DRAFT, sprint kk22 (KK6-F1). None of this text is approved yet. The
 * platform engineer's placeholders are replaced by growth's draft, and each
 * string waits on the compliance office to approve it, one by one. It renders
 * only while `FACT_CONFIRM_STEP_ENABLED` is true, which a test refuses while
 * `FACT_CONFIRM_COPY_STATUS` says placeholder. Nothing here is imported by the
 * landing page or any page that serves with the flag off.
 */
export const FACT_CONFIRM_COPY_STATUS = "placeholder_pending_growth_and_compliance" as "placeholder_pending_growth_and_compliance" | "approved";

/** GROWTH DRAFT kk22, pending compliance. The step's heading. */
export const FACTS_STEP_HEADING = "Check the facts your site is built from";

/**
 * GROWTH DRAFT kk22, pending compliance. Under the heading. "Built from", not
 * "says": the step lists the record whose digest the served site was built
 * from, and not every fact is printed on a page (a legal name may not be).
 */
export const FACTS_STEP_INTRO =
  "Your site is built from these facts about your business. Check each one before you pick a plan. If one is wrong, tell us below.";

/**
 * GROWTH DRAFT kk22, pending compliance (KK6-F1). The checkbox the owner ticks
 * to confirm. Recorded verbatim on every `fact_attestations` row the
 * confirmation writes, so a change here is a new wording and old rows keep the
 * words their owner saw. An attestation of truth only: first person, about the
 * facts, with no verb addressed to us (no agree, allow, authorize or let), so
 * it cannot be read as permission to act for the owner (INV-1). "Today" dates
 * the statement to the tick, which the row's timestamp records.
 */
export const FACTS_ATTEST_LABEL = "I checked every fact above. Each one is true for my business today.";

/** GROWTH DRAFT kk22, pending compliance. The confirm button. Title case, like the funnel's other buttons. */
export const FACTS_CONFIRM_BUTTON = "Confirm These Facts";

/** GROWTH DRAFT kk22, pending compliance. The disclosure that opens the report form. */
export const FACTS_REPORT_SUMMARY = "Something here is wrong";

/** GROWTH DRAFT kk22, pending compliance. The report form's list of facts. */
export const FACTS_REPORT_FIELDS_LEGEND = "Which facts are wrong?";

/** GROWTH DRAFT kk22, pending compliance. The note's label. */
export const FACTS_REPORT_NOTE_LABEL = "What should it say?";

/**
 * GROWTH DRAFT kk22, pending compliance. Under the note. True by
 * construction: the note is stored for the operator in `fact_corrections`,
 * which no generation or render path reads, and the owner never edits a fact.
 * It does not say a person reads every note or that we fix anything: that
 * waits on Brendan committing in writing to handle every report (spec, founder
 * note, "Left out on purpose").
 */
export const FACTS_REPORT_NOTE_HELP = "Your note comes to us. It is never put on your site as you wrote it.";

/** GROWTH DRAFT kk22, pending compliance. The report button. */
export const FACTS_REPORT_BUTTON = "Send This to Us";

/**
 * GROWTH DRAFT kk22, pending compliance. After a confirmation, `{date}` the
 * day it was recorded. One sentence: the status line and the plan buttons
 * right below already say plans are open, so a second "pick a plan" is cut.
 */
export function factsConfirmedLine(date: string): string {
  return `You confirmed these facts on ${date}.`;
}

/**
 * GROWTH DRAFT kk22, pending compliance. While a report is open. Plans are held
 * until an operator resolves it, then the step asks for a confirmation again.
 * No email tells the owner the report was resolved, so the line sends them
 * back here and promises no fix and no time.
 */
export const FACTS_HELD_LINE =
  "You told us a fact is wrong. Plans stay closed until we go through your report. After that, come back here and check the facts again.";

/**
 * GROWTH DRAFT kk22, pending compliance. When the step cannot show what the
 * site states: no built site, a site built from other facts than the record's,
 * or a store that cannot be read. One line for every reason, and it promises
 * nothing. It names no site, because one reason is that there is none.
 */
export const FACTS_UNAVAILABLE_LINE = "We can't show you your business facts right now. Plans stay closed until we can. Check back later.";

/** GROWTH DRAFT kk22, pending compliance. Above the plans while the step waits for a confirmation. */
export const FACTS_PLANS_WAIT_LINE = "Plans open when you confirm the facts above.";

/** GROWTH DRAFT kk22, pending compliance. After a report is saved. A report may name facts and carry no note, so it says "report". */
export const FACTS_REPORTED_LINE = "Thanks. We got your report.";

/**
 * GROWTH DRAFT kk22, pending compliance. The error lines, keyed by the
 * `?error=` code the actions redirect with. They render at the top of the
 * page, above the step, so none says "above" or "below".
 */
export const FACTS_ERROR_LINES = {
  facts_unconfirmed: "Confirm your business facts before you pick a plan.",
  facts_held: "You told us a fact is wrong. Plans stay closed until we go through your report.",
  facts_unavailable: FACTS_UNAVAILABLE_LINE,
  facts_changed: "Your business facts changed after you opened this page. Check them again.",
  facts_not_attested: "Tick the box if every fact is true. If one is wrong, tell us.",
  facts_report_empty: "Pick the fact that is wrong, or write what it should say.",
  facts_report_invalid: "We couldn't save your report. Try again.",
} as const;

export type FactsErrorCode = keyof typeof FACTS_ERROR_LINES;

/**
 * GROWTH DRAFT kk22, pending compliance. The label of each fact on the step.
 * Two changed from the placeholders: the two insurance facts now read apart
 * (liability cover the business carries, and plans a practice takes).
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
  warranty: "Warranty",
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
};

/** GROWTH DRAFT kk22, pending compliance, unchanged from the placeholders. Each free offer's name on the step; its terms follow it. */
export const FREE_OFFER_LABELS: Readonly<Record<FreeOfferKind, string>> = {
  estimate: "Free estimate",
  consultation: "Free consultation",
  inspection: "Free inspection",
  diagnostic: "Free diagnostic",
  second_opinion: "Free second opinion",
  service_call: "Free service call",
};

/**
 * GROWTH DRAFT kk22, pending compliance. The line for `acceptsTexts: true` (a
 * false value states nothing and is not shown). Says the whole fact the schema
 * defines (texts received, a person answers), so the owner attests to both.
 * "Your phone number", not "this number": the phone row is a separate row.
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
