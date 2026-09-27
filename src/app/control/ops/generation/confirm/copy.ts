/**
 * The confirm page's words for the two generation writes. Operator-facing
 * only. A `.ts` module so the screenshot script renders the same strings the
 * page does.
 *
 * ADR-0023, consequences: "The confirm page says the attempt costs a model
 * call whether or not it passes and that the live site stays up." The cost is
 * ADR-0002's estimate, still unmeasured (no live model call has run), and the
 * page says so.
 */

export const REGENERATE_WHAT =
  "Regenerate builds a new version of this tenant's site from its confirmed facts, beside the live one. The new version replaces the live site only if it passes the full QA gate. If it fails, goes stale, or comes out identical, it is discarded and recorded.";

export const REGENERATE_COST_AND_UPTIME =
  "This costs a model call whether or not the new version passes: an estimated $0.45 on the API channel, not yet measured. The live site stays up the whole time.";

export const REGENERATE_CASES: readonly string[] = [
  "Claimed tenant: the colors and fonts are kept, and the customer is emailed only if the new version replaces the old one. If that email cannot be sent, the regenerate is refused before any spend.",
  "Nothing served yet: this runs a first generation instead, and clears any recorded failure first.",
  "The live site shows the owner's own photos: refused before any spend, because a rebuild would take them down.",
];

export const CLEAR_FAILED_WHAT =
  "Clear the failed generation so the tenant is eligible to generate again. A failed generation never replaced the served version, so this touches no live site: it only removes the recorded failure. Fix the cause first, or the next generation fails the same way.";
