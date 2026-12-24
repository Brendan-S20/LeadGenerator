import type { ActionClass } from "@/lib/providers/types";

/**
 * The words an owner agrees to when connecting a Business Profile (issue #64).
 * INV-1: consent is per class, each class is its own unticked toggle, and a
 * grant stores the exact wording shown (`consent_grants.evidence`).
 *
 * Two classes, and they never stand in for each other:
 *   `profile_info`  a Google action class: changing the profile.
 *   `site_reviews`  not a Google class (the `site_photos` precedent of
 *                   2026-09-25): showing the profile's reviews on the owner's
 *                   own site. It never satisfies a `reviews` lookup, so it can
 *                   never authorize a reply on Google, and the reverse.
 *
 * The words are the compliance officer's replacement text of 2026-11-09
 * (PR #147, ruling b). They stay `draft_pending_compliance` until the flag
 * commit: the status flips in the same commit as the code that makes each
 * second sentence true, and any change to the words is a new version for
 * that office to approve.
 *
 * Wording approved by Brendan via SIC, 2026-12-15 10:11 AM ET, for both
 * `GBP_CONSENT_WORDING` texts as written (docs/03, amendment 2026-12-15).
 * The status stays `draft_pending_compliance`. Both second sentences now have
 * code behind them, still dark: the change email is queued in the owner notice
 * outbox and retried hourly (`owner-notices/`, migration 0086, applied in production by 2026-12-22), and
 * `approveDriftItem` has a caller (`control/account/gbp-drift-actions.ts`), and
 * /account lists open drift items (`control/account/gbp-controls.tsx`). A value
 * changed on Google is put to the owner as a drift item (`drift.ts`), and is
 * written only if they approve it. Compliance flips the status.
 */
export const CONSENT_COPY_STATUS = "draft_pending_compliance" as const;

export const SITE_REVIEWS_CLASS = "site_reviews" as const;

/** The classes a connect may record, in the order the owner reads them. */
export const GBP_CONNECT_CLASSES = ["profile_info", SITE_REVIEWS_CLASS] as const;
export type GbpConnectClass = (typeof GBP_CONNECT_CLASSES)[number];

/** Every class a grant row in this feature may carry. */
export type GbpGrantClass = ActionClass | typeof SITE_REVIEWS_CLASS;

export const GBP_CONSENT_WORDING: Readonly<Record<GbpConnectClass, string>> = {
  profile_info:
    "Let CustomerReady change the phone number, hours and website link on the Google Business Profile I connect here, to match the facts I confirmed for my site. CustomerReady will change nothing else on the profile. If Google or I change one of these on Google, CustomerReady will ask me before changing it back. CustomerReady will email me within 48 hours of every change it makes. I can turn this off at any time from my account.",
  site_reviews:
    "Let CustomerReady show the reviews from the Google Business Profile I connect here on my website, newest first, with a link to all of them on Google. CustomerReady will not leave out a review because of its rating, and will not reply to any review for me. I can turn this off at any time from my account.",
};
