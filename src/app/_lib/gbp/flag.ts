/**
 * Issue #64: Google Business Profile connect, profile sync and Google reviews
 * on the site, a code flag, false. While false, every entry point in this
 * directory refuses with `disabled` before it reads a token or calls Google.
 *
 * The connection is the manager model (finding 4 on PR #147, Brendan's
 * decision of 2026-11-10): the owner invites CustomerReady's own account as
 * Manager and we accept it; no owner token is held. Disconnect is not behind
 * this flag (INV-5).
 *
 * Flipping it is Brendan's call, after: Google grants Business Profile API
 * access to the Cloud project (case 5-3458000042388), the OAuth consent screen
 * is verified for business.manage, migrations 0046, 0051 and 0062 are approved and
 * applied (0062 holds the store's transactions; a disconnect before it is
 * applied falls back to two writes), the compliance officer rules on the
 * consent wording and the change notice, the removal retry and the poller
 * have a scheduled route (compliance finding 3 on PR #199: `/api/cron/gbp-manager`,
 * daily, with its 5-business-day ops alert; the compliance officer rules on
 * that alert kind, `gbp_removal_pending`), and the /account
 * manager steps and the /ops view are screenshot-proven and approved.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const GBP_ENABLED = false as boolean;
