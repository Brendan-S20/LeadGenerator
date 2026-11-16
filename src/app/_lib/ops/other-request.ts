/**
 * The stored contract for an "Other business" /start request (issue #240,
 * PR #241): the request's `trade` text holds `other: <description>`, the
 * owner's own words after the prefix, and names no industry pack.
 *
 * This is the console's own reader of that contract, written to the stored
 * shape rather than to #241's helpers, so the Requests inbox (issue #170)
 * reads an Other request correctly whether or not #241's form change has
 * merged. It decides nothing about the form: it only answers "is this stored
 * trade an Other request, and what did the owner say they do".
 *
 * An Other request is never built from automatically: it has no pack, so
 * "Create business record" is not offered for it and `createProspectFromIntake`
 * refuses it (`packForTrade` maps it to null). An operator reads it and
 * decides by hand.
 */

/** The prefix an Other request's stored `trade` starts with. */
export const OTHER_REQUEST_PREFIX = "other: ";

/** The badge ops shows on an Other request. Matches #241's label. */
export const OTHER_REQUEST_BADGE = "Other business: manual review";

/** The longest description the console shows whole; #241's form caps it at 200. */
const DESCRIPTION_MAX = 400;

/**
 * The owner's description when `trade` is a stored Other request, else null.
 * A prefix with nothing (or only whitespace) after it is not an Other
 * request; neither is any text that does not start with the exact prefix.
 */
export function otherRequestDescription(trade: unknown): string | null {
  if (typeof trade !== "string" || !trade.startsWith(OTHER_REQUEST_PREFIX)) return null;
  const rest = trade
    .slice(OTHER_REQUEST_PREFIX.length)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (rest.length === 0) return null;
  return rest.length > DESCRIPTION_MAX ? `${rest.slice(0, DESCRIPTION_MAX)}...` : rest;
}

export function isOtherRequestTrade(trade: unknown): trade is string {
  return otherRequestDescription(trade) !== null;
}
