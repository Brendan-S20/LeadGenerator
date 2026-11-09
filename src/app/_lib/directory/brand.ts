/**
 * Issue #125, ADR-0046. The directory's name and domain live here and only
 * here, so a rename is one edit: Brendan, 2026-11-09, the brand is
 * HireLocalPros and the domain is registered on the team's Vercel account.
 * `brand.test.ts` fails if either string is written out in any other file.
 * Nothing in the name, the copy or the markup may imply an affiliation with
 * any other directory or review site.
 */
export const DIRECTORY_BRAND = "HireLocalPros";

/**
 * The directory's own domain, bare (no scheme, no path). Phase 1 reads it
 * nowhere else yet: the routes serve on the control host at `/pros` and are
 * self-canonical there. Attaching the domain to the deployment, and then
 * serving and canonicalizing the directory on it, is a post-merge step.
 */
export const DIRECTORY_DOMAIN = "hirelocalpros.app";

/** The control-host path the directory serves under (`src/app/control/pros`). */
export const DIRECTORY_BASE_PATH = "/pros";

/**
 * The spec's disclosure, shown on every directory page, verbatim. Every listed
 * business pays for CustomerReady, and a reader is told so before anything on
 * the page could read as a neutral ranking.
 */
export const DIRECTORY_DISCLOSURE = "Every business listed here is a CustomerReady customer.";

/** How results are ordered, stated on every results page. There is no paid placement. */
export const DIRECTORY_ORDER_NOTE = "Listed in alphabetical order. No business pays to appear higher.";
