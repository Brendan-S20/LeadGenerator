/**
 * Issue #64: each live review names its source on its own card, so a review
 * read alone (a screenshot, a reader who skips the summary line) still says it
 * is Google's. Only `gbp_live` carries it; text we wrote or the owner supplied
 * never does (INV-22). Its own module so the renderer change stays one import
 * and one line in html.ts.
 */
export const GBP_REVIEW_SOURCE = "Google review";
