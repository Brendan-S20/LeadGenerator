/**
 * Issue #69: drafted replies to Google reviews, a code flag, false. While
 * false, /account shows nothing of the feature, every owner action refuses,
 * the drafting run drafts nothing and sends no digest, and the post step
 * refuses before it reads a grant or calls Google.
 *
 * Posting also needs `GBP_ENABLED` (issue #64), which is false too. Flipping
 * this is Brendan's call on the PR, after: Business Profile API access, the
 * compliance ruling on the reply consent wording, the digest email and the
 * 48-hour posted notice (approval: legal), migration 0053 applied
 * (approval: migration), and the /account and /ops screens screenshot-proven
 * (approval: visual).
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const REVIEW_REPLIES_LIVE = false as boolean;
