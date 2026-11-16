/**
 * Issue #227: the owner address step's words, on /account inside the facts
 * step. Owner-facing, so the compliance office reviews it on the PR before it
 * merges; a change goes back to the office first. No legal text beyond the
 * rule's own citation in `src/lib/industry/state-rules.ts`.
 *
 * Plain words, no em dashes (house rule 10), no superlatives.
 */

/** The longest street and city the step takes, in characters. */
export const STREET_MAX = 120;
export const CITY_MAX = 60;

export const OWNER_ADDRESS_COPY_STATUS = "pending_compliance_review" as "pending_compliance_review" | "approved";

/** The step's own heading, under the facts step heading. */
export const OWNER_ADDRESS_HEADING = "Your business street address";

/**
 * The one line saying why. `state` is the state's name ("Michigan"),
 * `citation` the rule's own ("R 338.1532(1)").
 */
export function ownerAddressWhyLine(state: string, citation: string): string {
  return `${state} requires your business street address, as shown on your license, on your site for this trade (${citation}). A PO box or a phone number alone does not count.`;
}

export const OWNER_ADDRESS_STREET_LABEL = "Street address";
export const OWNER_ADDRESS_STREET_HELP = "The number and street shown on your license.";
export const OWNER_ADDRESS_CITY_LABEL = "City";
export const OWNER_ADDRESS_ZIP_LABEL = "ZIP code";
/** Above the city, state and ZIP already on record. */
export const OWNER_ADDRESS_ON_RECORD_LABEL = "City, state and ZIP on record";

/**
 * Shown above the button and recorded word for word on the audit row, so we
 * can tell the owner supplied the address and what they were told.
 */
export const OWNER_ADDRESS_ATTEST_LINE = "By saving, you confirm this is your business street address as it appears on your license.";

export const OWNER_ADDRESS_BUTTON = "Save Address";

/** After a save (`?address=saved`). */
export const OWNER_ADDRESS_SAVED_LINE =
  "Address saved. We add it to your site's footer and contact details when we rebuild your site, before it can go public.";

/** The refusals, by code, each shown inline under the field it is about. */
export const OWNER_ADDRESS_ERROR_LINES = {
  street_empty: "Enter your street address.",
  street_po_box: "A PO box does not count. Enter the street address where your business is.",
  street_invalid: "Enter the number and street where your business is.",
  street_too_long: "That street address is too long. Enter just the number and street.",
  city_missing: "Enter your city.",
  zip_invalid: "Enter your 5 digit ZIP code.",
  address_unavailable: "We could not save your address right now. Nothing changed. Try again later.",
} as const;

export type OwnerAddressErrorCode = keyof typeof OWNER_ADDRESS_ERROR_LINES;

export function isOwnerAddressErrorCode(value: unknown): value is OwnerAddressErrorCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(OWNER_ADDRESS_ERROR_LINES, value);
}
