import { NO_PHONE_LINE } from "@/app/_lib/accounts/phone-copy";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";

/**
 * The owner's publish lines on /account (ADR-0034). Plain and short, one fact
 * each, and none says more than the code did: a refusal says nothing went
 * public, because nothing did.
 */

export const REVIEW_HEADING = "Review your site before it goes public";
export const REVIEW_INTRO = "These are the pages that will go public, as visitors will see them. Open each one and look it over.";
/** Issue #41: with the switch on, this box is also the approval to be listed, so it says so. */
export const REVIEW_CHECKBOX: string = PUBLIC_SITES_INDEXABLE
  ? "I looked at every page. They are ready to go public, and search engines can list them."
  : "I looked at every page and they are ready to go public.";
export const PUBLISH_BUTTON = "Confirm and publish";
export const REVIEW_UNAVAILABLE = "Your pages aren't ready to review yet.";

export function reviewConfirmedLine(date: string): string {
  return `You confirmed these pages on ${date}.`;
}

/** Issue #41: the trade pages and the preview link email say the same thing, and change with the switch. */
export const BUILT_SITE_LISTING: string = PUBLIC_SITES_INDEXABLE
  ? "Search engines are told not to list the site we build for you until your plan is running and you approve it."
  : "Search engines are told not to list the site we build for you.";

/** Issue #41: the box on a site that is public and not listed. Shown only while `PUBLIC_SITES_INDEXABLE` is on. */
export const LISTING_EYEBROW = "Search engines";
export const LISTING_APPROVE_HEADING = "Let search engines list your site";
export const LISTING_APPROVE_INTRO = "Your site is public, but search engines are told not to list it. Look over each page, then approve it.";
export const LISTING_CHECKBOX = "I looked at every page, and search engines can list them.";
export const LISTING_BUTTON = "Approve my site";

/** The launch hold (`PUBLISH_LIVE` false). */
export const PUBLISH_HOLD_LINE = "Publishing opens soon. Your site stays at the private link until then.";

/** The /account published panel once the site is live, in place of the private link line. */
export function publicAddressLine(address: string): string {
  return `Your site is public at ${address}.`;
}

/**
 * Issue #251: a site ops took offline (a hold, a take-down) or one with a
 * take-down request still open goes back up only through an operator. The
 * owner reads one of these in place of the review form, and the same line if
 * a publish attempt is refused for it. Proposed on the #251 draft PR, pending
 * legal.
 *
 * Issue #257 (Brendan, Nov 17 2026: billing continues while a site is held or
 * taken down): `takedown_requested` ends with his approved line "Your plan
 * keeps running while we look into it." (12:02 PM ET, word for word); the
 * `takedown` and `offline_hold` additions are the scope's section 4 wording.
 */
export const HELD_HEADING = "Your public site is offline";
export const HELD_LINES = Object.freeze({
  offline_hold:
    "We took your site offline for now, so it can't go public from here. Your private link still works. If you have a question, contact us. Your plan and its billing keep running.",
  takedown:
    "We took your site offline because we got a request to remove it. It can't go public from here. Contact us to put it back up. Your private link still works. Your plan and its billing keep running. You can cancel any time from Plan & domain.",
  takedown_requested:
    "We got a request to take your site down, and we're looking into it. Your site can't go public from here until we're done. Your private link still works. Your plan keeps running while we look into it.",
} as const);

/**
 * Issue #257: on My site and Photos while one of the owner's photos is held
 * behind the plain placeholder (scope section 4 wording). Only a whole-site
 * request puts the site in the held box above; a photo request leaves it up.
 */
export const PHOTO_HELD_LINE = "We swapped one of your photos for a plain placeholder because someone asked us to review it. Your site is still up. We'll tell you what we decide.";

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
  listed: "You approved your site. Search engines can list it now, and they decide if and when it shows.",
  listing_refused: "We couldn't record your approval, so search engines are still told not to list your site. Try again later.",
  offline_hold: HELD_LINES.offline_hold,
  takedown: HELD_LINES.takedown,
  takedown_requested: HELD_LINES.takedown_requested,
  unavailable: "Publishing isn't working right now. Nothing went public. Try again later.",
} as const);

export type PublishLineCode = keyof typeof PUBLISH_LINES;

export function publishLine(code: string | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(PUBLISH_LINES, code) ? PUBLISH_LINES[code as PublishLineCode] : null;
}
