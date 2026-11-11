/**
 * Issue #41, part 2 (ADR-0055). While false, a prospect (unclaimed) site that
 * Brendan has index-approved still serves exactly as an outreach site does
 * today: noindex, the take-down note at the bottom. True, and only with that
 * per-site approval, the site indexes and carries the approved prospect
 * notice at the top of every page (`./prospect-notice.ts`).
 *
 * Ships false. Turning it on is a reviewed commit that cites Brendan's go in
 * the journal, after the first prospect site he wants public is approved on
 * /ops/indexing. It never indexes a site by itself: approval is per site.
 */
export const PROSPECT_SITES_PUBLIC = false as boolean;
