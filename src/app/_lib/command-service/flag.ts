/**
 * Issue #70: Command's three service lines, a code flag, on since Brendan's
 * call of 2026-10-30 (migration 0043 applied on north-leads). While false,
 * /account shows no named contact and no call booking, the owner's booking
 * actions refuse, no landing page serves on a tenant site, the billing copy
 * keeps the three lines Coming soon, and no quarterly call or refresh email
 * is sent. /ops still shows the queue and lets an operator set times, make a
 * landing page and record a refresh, so the process can be rehearsed.
 * While true, the billing copy lists the three lines as included. The owner
 * side (named contact, booking, landing pages, Command email) also waits on
 * CONTACT_INBOX_LIVE through `commandServiceOn` (see ADR-0043).
 *
 * `as boolean` keeps both branches type-checked.
 */
export const COMMAND_SERVICE_ENABLED = true as boolean;
