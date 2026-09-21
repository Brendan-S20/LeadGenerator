/**
 * The fields CONFIRM collects, and which of them a Places suggestion may ever
 * speak to.
 *
 * Key names are `business_facts` key names on purpose. CONFIRM's output is the
 * only lawful input to generation (ADR-0011), so the record it emits has to be
 * consumable by the pipeline without a translation layer that could quietly
 * rename a field and break claim tracing.
 *
 * `adoptable` does not mean "we fill it". It means a suggestion for that field
 * may be displayed in the Google panel, so the customer may click to adopt it.
 * Nothing here is ever written into a form input by the server. INV-21,
 * ADR-0011.
 */

export const CONFIRM_FIELDS = [
  { key: "displayName", label: "Business name", kind: "text", adoptable: true, required: true },
  { key: "legalName", label: "Legal name, if different", kind: "text", adoptable: false, required: false },
  // v1 is a plain typed field. The Place Autocomplete end-user address
  // carve-out reaches only a street address a prospect types and selects, and
  // v1 has no Autocomplete widget at all, so this field is never adoptable.
  // Separately, the landed Places adapter (`src/lib/providers/places/`)
  // exposes one combined `formattedAddress` line rather than separate street,
  // city, region and postal code fields, so there is nothing structured to
  // adopt into any of the four address fields even if the policy allowed it.
  // See INV-6 as amended.
  { key: "street", label: "Street address", kind: "text", adoptable: false, required: true },
  { key: "city", label: "City", kind: "text", adoptable: false, required: true },
  { key: "region", label: "State", kind: "text", adoptable: false, required: true },
  { key: "postalCode", label: "ZIP code", kind: "text", adoptable: false, required: true },
  // The only other adoptable field: the adapter's `nationalPhoneNumber`.
  { key: "phone", label: "Phone", kind: "text", adoptable: true, required: false },
  { key: "email", label: "Email", kind: "text", adoptable: false, required: false },
  { key: "description", label: "What you do, in your own words", kind: "textarea", adoptable: false, required: false },
] as const;

export type ConfirmField = (typeof CONFIRM_FIELDS)[number];
export type FactKey = ConfirmField["key"];

export const FACT_KEYS: readonly FactKey[] = CONFIRM_FIELDS.map((f) => f.key);
/** Cast used only where zod needs a non-empty tuple of string literals. */
export const FACT_KEY_ENUM = FACT_KEYS as unknown as [FactKey, ...FactKey[]];

/**
 * Keys a suggestion is permitted to carry.
 *
 * This is an allowlist and not a convenience: it is the last place a rating, a
 * review body, a photo reference or a place type can be dropped before it
 * reaches our side of the screen. A field the form does not collect is a field
 * no adapter can hand us. INV-21.
 */
export const ADOPTABLE_KEYS: readonly FactKey[] = CONFIRM_FIELDS.filter((f) => f.adoptable).map(
  (f) => f.key,
);

export const REQUIRED_KEYS: readonly FactKey[] = CONFIRM_FIELDS.filter((f) => f.required).map(
  (f) => f.key,
);

export function isFactKey(value: string): value is FactKey {
  return (FACT_KEYS as readonly string[]).includes(value);
}

export function isAdoptableKey(value: string): value is FactKey {
  return (ADOPTABLE_KEYS as readonly string[]).includes(value);
}

export function fieldLabel(key: FactKey): string {
  return CONFIRM_FIELDS.find((f) => f.key === key)?.label ?? key;
}

/** Form input names. Namespaced so a stray key cannot be read as a fact. */
export const VALUE_PREFIX = "f:";
export const ADOPTED_PREFIX = "adopted:";
export const PLACE_ID_INPUT = "placeId";
export const ATTEST_INPUT = "attest";

export function valueInputName(key: FactKey): string {
  return `${VALUE_PREFIX}${key}`;
}

export function adoptedInputName(key: FactKey): string {
  return `${ADOPTED_PREFIX}${key}`;
}
