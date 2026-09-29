import type { FreeOfferKind } from "@/lib/industry/offers";
import type { ConfirmableFactKey } from "@/app/_lib/sites/attestations";

/**
 * Every customer-facing string of the confirm step (L10-kk2), in one module.
 *
 * PLACEHOLDERS. None of this text is approved. It was written by the platform
 * engineer so the step can be built and screenshot, and it waits on growth to
 * draft and the compliance office to approve, string by string. It renders
 * only while `FACT_CONFIRM_STEP_ENABLED` is true, which a test refuses while
 * `FACT_CONFIRM_COPY_STATUS` says placeholder. Nothing here is imported by the
 * landing page or any page that serves with the flag off.
 */
export const FACT_CONFIRM_COPY_STATUS = "placeholder_pending_growth_and_compliance" as "placeholder_pending_growth_and_compliance" | "approved";

/** PLACEHOLDER. The step's heading. */
export const FACTS_STEP_HEADING = "Check the facts on your site";

/** PLACEHOLDER. Under the heading. */
export const FACTS_STEP_INTRO =
  "Your site says these things about your business. Check each one before you pick a plan. If something is wrong, tell us below.";

/**
 * PLACEHOLDER. The checkbox the owner ticks to confirm. Recorded verbatim on
 * every `fact_attestations` row the confirmation writes, so a change here is
 * a new wording and old rows keep the words their owner saw.
 */
export const FACTS_ATTEST_LABEL = "I checked every fact above. They are correct for my business.";

/** PLACEHOLDER. The confirm button. Title case, like the funnel's other buttons. */
export const FACTS_CONFIRM_BUTTON = "Confirm These Facts";

/** PLACEHOLDER. The disclosure that opens the report form. */
export const FACTS_REPORT_SUMMARY = "Something here is wrong";

/** PLACEHOLDER. The report form's list of facts. */
export const FACTS_REPORT_FIELDS_LEGEND = "Which facts are wrong?";

/** PLACEHOLDER. The note's label. */
export const FACTS_REPORT_NOTE_LABEL = "What should it say?";

/**
 * PLACEHOLDER. Under the note. True by construction: the note is stored for
 * the operator in `fact_corrections`, which no generation or render path
 * reads, and the owner never edits a fact.
 */
export const FACTS_REPORT_NOTE_HELP = "We read this ourselves. Your note is never put on your site as you wrote it.";

/** PLACEHOLDER. The report button. */
export const FACTS_REPORT_BUTTON = "Send This to Us";

/** PLACEHOLDER. After a confirmation, `{date}` the day it was recorded. */
export function factsConfirmedLine(date: string): string {
  return `You confirmed these facts on ${date}. You can pick a plan below.`;
}

/** PLACEHOLDER. While a report is open. Plans are held until an operator resolves it. */
export const FACTS_HELD_LINE =
  "You told us something on your site is wrong. We will look at it. You can pick a plan after that, once you have checked the facts again.";

/**
 * PLACEHOLDER. When the step cannot show what the site states: no built site,
 * a site built from other facts than the record's, or a store that cannot be
 * read. One line for every reason, and it promises nothing.
 */
export const FACTS_UNAVAILABLE_LINE = "We can't show you the facts on your site right now, so plans are not open yet. Check back later.";

/** PLACEHOLDER. Above the plans while they are held. */
export const FACTS_PLANS_WAIT_LINE = "Check the facts on your site above before you pick a plan.";

/** PLACEHOLDER. After a report is saved. */
export const FACTS_REPORTED_LINE = "Thanks. We have your note.";

/** PLACEHOLDER. The error lines, keyed by the `?error=` code the actions redirect with. */
export const FACTS_ERROR_LINES = {
  facts_unconfirmed: "Check and confirm the facts on your site before you pick a plan.",
  facts_held: "You told us a fact is wrong. Plans open once we have looked at it.",
  facts_unavailable: FACTS_UNAVAILABLE_LINE,
  facts_changed: "The facts on your site changed after you opened this page. Check them again.",
  facts_not_attested: "Tick the box to confirm the facts, or tell us what is wrong.",
  facts_report_empty: "Choose a fact that is wrong, or tell us what it should say.",
  facts_report_invalid: "We couldn't save that. Try again.",
} as const;

export type FactsErrorCode = keyof typeof FACTS_ERROR_LINES;

/** PLACEHOLDER. The label of each fact on the step. */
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
  insuranceLiability: "Insurance",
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
  insuranceAccepted: "Insurance accepted",
  specialties: "Specialties",
  gallery: "Past jobs",
};

/** PLACEHOLDER. Each free offer's name on the step; its terms follow it. */
export const FREE_OFFER_LABELS: Readonly<Record<FreeOfferKind, string>> = {
  estimate: "Free estimate",
  consultation: "Free consultation",
  inspection: "Free inspection",
  diagnostic: "Free diagnostic",
  second_opinion: "Free second opinion",
  service_call: "Free service call",
};

/** PLACEHOLDER. The line for `acceptsTexts: true` (a false value states nothing and is not shown). */
export const FACTS_ACCEPTS_TEXTS_LINE = "Yes. This number takes texts, and a person answers them.";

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
