/**
 * Issue #71: a Command owner keeps a second location in /account. A code
 * flag, false. While false, /account does not render the section, every
 * owner action refuses before it reads anything, and no production path
 * reads or writes `business_locations`.
 *
 * Flipping it is Brendan's call on the PR, once the /account section is
 * screenshot-proven (approval: visual). Migration 0044 was applied on Nov 9,
 * 2026 (schema_migrations version 20261109193602) and the postgres store is
 * wired in `store.ts`; neither is a reason to flip it on its own.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const LOCATIONS_LIVE = false as boolean;
