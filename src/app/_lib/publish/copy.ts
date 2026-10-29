import { NO_PHONE_LINE } from "@/app/_lib/accounts/phone-copy";

/**
 * The owner's publish lines on /account (ADR-0034). Plain and short, one fact
 * each, and none says more than the code did: a refusal says nothing went
 * public, because nothing did.
 */

export const REVIEW_HEADING = "Review your site before it goes public";
export const REVIEW_INTRO = "These are the pages that will go public, as visitors will see them. Open each one and look it over.";
export const REVIEW_CHECKBOX = "I looked at every page and they are ready to go public.";
export const PUBLISH_BUTTON = "Confirm and publish";
export const REVIEW_UNAVAILABLE = "Your pages aren't ready to review yet.";

export function reviewConfirmedLine(date: string): string {
  return `You confirmed these pages on ${date}.`;
}

/** The launch hold (`PUBLISH_LIVE` false). */
export const PUBLISH_HOLD_LINE = "Publishing opens soon. Your site stays at the private link until then.";

/** The /account published panel once the site is live, in place of the private link line. */
export function publicAddressLine(address: string): string {
  return `Your site is public at ${address}.`;
}

/** The redirect codes the publish action can return, and what the owner reads for each. */
export const PUBLISH_LINES = Object.freeze({
  live: "Your site is public.",
  launch_hold: PUBLISH_HOLD_LINE,
  review_needed: "Look over each page and tick the box first.",
  review_stale: "Your site changed since you confirmed it. Look over the pages again.",
  plan_not_active: "Publishing opens once your plan is active.",
  test_mode: "A test plan can't publish. Your site stays at the private link.",
  plan_paused: "Your plan is paused, so your site can't go public yet. It stays at the private link.",
  facts_unconfirmed: "Confirm the facts on your site first.",
  // Issue #54: the same line checkout uses.
  no_phone: NO_PHONE_LINE,
  no_site: "Your site can't publish right now. Nothing went public.",
  facts_changed: "Your business facts changed since this site was built, so it can't publish yet. Nothing went public.",
  qa_blocked: "A check found something to fix before your site can go public. Nothing went public.",
  already_live: "Your site is already public.",
  unavailable: "Publishing isn't working right now. Nothing went public. Try again later.",
} as const);

export type PublishLineCode = keyof typeof PUBLISH_LINES;

export function publishLine(code: string | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(PUBLISH_LINES, code) ? PUBLISH_LINES[code as PublishLineCode] : null;
}
