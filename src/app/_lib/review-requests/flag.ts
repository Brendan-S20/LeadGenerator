/**
 * Issue #65: review request emails, a code flag, false. While false, /account
 * shows nothing of the feature, its actions refuse, and the cron sends
 * nothing. Flipping it is Brendan's call on the PR, after the compliance
 * ruling on the email text and the owner statement, growth's approval of the
 * copy, and a live outbound sender on its own domain (see ADR-0042).
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const REVIEW_REQUESTS_ENABLED = false as boolean;
