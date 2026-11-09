/**
 * Issue #125, ADR-0045. The directory's name lives here and only here: the
 * name is a placeholder (Brendan, 2026-11-09, the brand is undecided), so a
 * rename is one edit. `brand.test.ts` fails if the placeholder string appears
 * in any other file. Nothing in the name, the copy or the markup may imply an
 * affiliation with any other directory or review site.
 */
export const DIRECTORY_BRAND = "Local Pros Directory";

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
