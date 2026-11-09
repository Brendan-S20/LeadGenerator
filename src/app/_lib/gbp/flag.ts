/**
 * Issue #64: Google Business Profile connect, profile sync and Google reviews
 * on the site, a code flag, false. While false, every entry point in this
 * directory refuses with `disabled` before it reads a token or calls Google.
 *
 * Flipping it is Brendan's call, after: Google grants Business Profile API
 * access to the Cloud project (case 5-3458000042388), the OAuth consent screen
 * is verified for business.manage, migration 0045 is approved and applied, the
 * compliance officer rules on the consent wording and the change notice, and
 * the /account connect screen and /ops view are built and screenshot-proven.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const GBP_ENABLED = false as boolean;
