/**
 * Funnel copy for the accounts flow. Canonical source:
 * `docs/copy-funnel-spec.md` (growth, sprint 2026-09-21-e), wired verbatim
 * where a render surface exists for it. The three customer emails
 * (`magic_link`, `receipt`, `subscription_canceled`) are not here: their
 * approved, pinned wording lives in `./notices.ts` (INV-28 ruling
 * 2026-09-27); the two older email body functions that lived here are
 * retired, and `notices.test.ts` asserts their lines gone.
 */

/** Verbatim, docs/copy-funnel-spec.md section 2. */
export function claimHeadline(businessName: string): string {
  return `Make ${businessName} yours.`;
}

/**
 * Section 2's pitch, re-cut 2026-09-22 to three paragraphs in wedge order:
 * ownership, then no-sales-call as integrity, then terms. The domain word is
 * the primary gated line, unlocked 2026-09-23 by ADR-0013 (the customer is
 * the registrant); the retired safe-now fallback must not come back.
 *
 * Three strings, not one joined string, because the spec's shape is three
 * paragraphs and the claim page renders one `<p>` each. The export pair does
 * not live in here: it is single-sourced in `src/lib/render/html.ts` and
 * rendered after the pitch, profile sentence first, never merged (INV-26).
 */
export const CLAIM_PITCH: readonly string[] = [
  "The domain goes in your name. The site and the writing are yours, and every photo you send us stays yours. Your Google Business Profile stays yours the whole time, and we work on it as your manager, which is how Google requires anyone who works on your profile to do it.",
  "There is no sales call. What this page says is the deal. There is no rep whose promises land somewhere different from the agreement, because there is no rep.",
  "No contract. No setup fee. Cancel from your account any time, no notice period.",
];

/** Verbatim, section 2. */
export const LADDER_FOOTER = "$0 setup, month to month, cancel anytime, all three tiers.";

/** Verbatim, section 2. */
export const EMAIL_ASK_LABEL = "Where should we send it?";
/** Verbatim, section 2. */
export const EMAIL_ASK_HELP = "We send one link. No password to make up or remember.";
/** Verbatim, section 2. */
export const SEND_LINK_BUTTON = "Send My Link";

/**
 * Section 6, the account page's state line. Only "claimed" has no direct row
 * in the spec (the spec's four states are active, past due, canceled,
 * published-but-not-live); it is this app's pre-subscription state, written to
 * the same register.
 *
 * `canceled` and `paused` are the compliance office's (INV-28 ruling
 * 2026-09-27, "The account page lines"). The canceled line is true because a
 * cancel voids open invoices and nothing collects afterwards (L6); a line
 * naming stopped work returns only when that work exists, reviewed first.
 * `paused` is not a subscription state: it is an active plan whose collection
 * is paused (behavior void, ADR-0025), shown in place of the active line.
 *
 * The canceled state's old second line (the "you keep" sweep) is withdrawn
 * with no replacement (INV-26 ruling 2026-09-27). The canceled page renders
 * this line, the site line, then the export sentences chosen per tenant in
 * `./notices.ts`.
 */
export const ACCOUNT_STATE_COPY: Record<"claimed" | "active" | "paused" | "past_due" | "canceled", string> = {
  claimed: "Pick a plan to publish your site.",
  active: "Billed in test mode. Your site is built and paid for.",
  paused: "Your plan is paused. You won't be charged for the time it's paused, and your site stays up.",
  past_due:
    "Your last payment didn't go through. Update your card and we'll try again. Nothing on your site changes while we retry.",
  canceled: "Your plan is canceled. You won't be charged again.",
};

/** Verbatim, section 7, `{date}` filled from the subscription's `canceledAt`. */
export function cancelConfirmation(date: string): string {
  return `Canceled, effective ${date}. No fee, no notice period. You're welcome to come back any time.`;
}
