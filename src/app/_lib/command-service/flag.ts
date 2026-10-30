/**
 * Issue #70: Command's three service lines, a code flag, false. While false,
 * /account shows no named contact and no call booking, the owner's booking
 * actions refuse, no landing page serves on a tenant site, the billing copy
 * keeps the three lines Coming soon, and no quarterly call or refresh email
 * is sent. /ops still shows the queue and lets an operator set times, make a
 * landing page and record a refresh, so the process can be rehearsed.
 * Flipping it is Brendan's call after the migration and visual review on the
 * PR (see ADR-0043).
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const COMMAND_SERVICE_ENABLED = false as boolean;
