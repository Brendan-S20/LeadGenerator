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
 * Flipping it is Brendan's call, after: Business Profile API access for the
 * Cloud project (granted Oct 29, 2026, case 2-7449000041654, project 4023184502,
 * 300 QPM; the earlier case 5-3458000042388 was rejected, see ADR-0045) is
 * confirmed switched on in the Cloud Console, the OAuth consent screen
 * is verified for business.manage, migrations 0046, 0051 and 0062 are approved and
 * applied (0062 holds the store's transactions; a disconnect before it is
 * applied falls back to two writes), the compliance officer rules on the
 * consent wording and the change notice, the removal retry and the poller
 * have a scheduled route (compliance finding 3 on PR #199: `/api/cron/gbp-manager`,
 * daily, with its 5-business-day ops alert), and the /account
 * manager steps and the /ops view are screenshot-proven and approved.
 *
 * Ruling made (SIC, Dec 2, 2026): `gbp_removal_pending` is an approved
 * internal ops alert, not outreach. It goes to the ops alert inbox only, carries
 * identifiers and times only (slug, cause, requested-at, due date), never
 * mails a tenant or a customer, and is NOT gated by this flag, same as the
 * removal retry: a removal owed under INV-5 must not go silent because the
 * flag is off.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const GBP_ENABLED = false as boolean;
