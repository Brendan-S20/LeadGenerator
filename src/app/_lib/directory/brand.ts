/**
 * Issue #125, ADR-0048. The directory's name and domain live here and only
 * here, so a rename is one edit: Brendan, 2026-11-09, the brand is
 * HireLocalPros and the domain is registered on the team's Vercel account.
 * `brand.test.ts` fails if either string is written out in any other file.
 * Nothing in the name, the copy or the markup may imply an affiliation with
 * any other directory or review site.
 */
export const DIRECTORY_BRAND = "HireLocalPros";

/**
 * The directory's own domain, bare (no scheme, no path). Every directory page
 * is canonical here (`./host`), and the middleware serves the pages on it only
 * while `DIRECTORY_LIVE` is true. No customer can claim it as a custom domain
 * (`ownDomains`). Attaching it to the deployment is a separate, manual step.
 */
export const DIRECTORY_DOMAIN = "hirelocalpros.app";

/** The path the directory's app routes live under (`src/app/control/pros`). Its own domain serves them without it. */
export const DIRECTORY_BASE_PATH = "/pros";

/**
 * The spec's disclosure, shown on every directory page, verbatim. Every listed
 * business pays for CustomerReady, and a reader is told so before anything on
 * the page could read as a neutral ranking.
 */
export const DIRECTORY_DISCLOSURE = "Every business listed here is a CustomerReady customer.";

/** How results are ordered, stated on every results page. There is no paid placement. */
export const DIRECTORY_ORDER_NOTE = "Listed in alphabetical order. No business pays to appear higher.";
