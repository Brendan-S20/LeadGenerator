/**
 * Issue #71: a Command owner keeps a second location in /account. A code
 * flag, false. While false, /account does not render the section, every
 * owner action refuses before it reads anything, and no production path
 * reads or writes `business_locations`.
 *
 * Flipping it is Brendan's call on the PR, after migration 0044 is approved
 * and applied (approval: migration), a postgres store is wired in
 * `store.ts`, and the /account section is screenshot-proven (approval: visual).
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const LOCATIONS_LIVE = false as boolean;
