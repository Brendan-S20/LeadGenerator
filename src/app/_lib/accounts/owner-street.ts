import { STREET_MAX, type OwnerAddressErrorCode } from "./owner-address-copy";

/**
 * The owner street check (issue #227), in its own module so the /start form
 * (issue #484) runs exactly the check the /account address step runs, without
 * pulling the step's server-side stores into the form's schema.
 */

/** Control characters out, runs of space to one, trimmed. */
export function cleanLine(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
}

/**
 * What follows "Post Office" when it names a street: "Post Office Rd", "Post
 * Office Pkwy", "Post Office Creek Rd". The second list is street words that
 * also start a place or another street ("Post Office Park Ave", "Post Office
 * Point Pleasant"), so they count only where the street ends: at the end of
 * the line, a comma or a unit.
 */
const STREET_AFTER_POST_OFFICE = [
  /(?:road|rd|street|st|avenue|ave|lane|ln|drive|dr|square|sq|alley|aly|way|court|ct|place|pl|plaza|plz|loop|hill|highway|hwy|boulevard|blvd|circle|cir|trail|trl|pike|row|terrace|ter|parkway|pkwy|(?:cross|creek)\s+(?:road|rd))\b/,
  /(?:park|path|run|walk|ridge|rdg|point|pt|bend|bnd)(?=\.?\s*(?:$|[,#]|(?:suite|ste|unit|apt)\b))/,
].map((words) => words.source).join("|");

/**
 * A PO box in any of its usual spellings: "PO Box 12", "P.O. Box", "P O B",
 * "POB 12", "Post Office Box", "Box 12", "PMB 4", a private or postal mail
 * box, a PO drawer, a lock box, "General Delivery". A street that merely
 * contains the letters ("Box Elder Rd", "Pobst Ave") is not one, and neither
 * is a street named after the post office ("12 Post Office Rd").
 */
const PO_BOX = new RegExp(
  `\\b(?:${[
    /p\s*\.?\s*o\s*\.?\s*b(?:ox|\.)?|pob/.source,
    `post\\s*office(?!\\s+(?:${STREET_AFTER_POST_OFFICE}))\\s*(?:box|drawer)?`,
    /p\s*\.?\s*o\s*\.?\s*drawer|box\s*#?\s*\d+|pmb|private\s+mail\s*box|postal\s+box|lock\s*box|general\s+delivery/.source,
  ].join("|")})(?=$|[\\s#.,:\\d])`,
  "i",
);

export function isPoBox(value: string): boolean {
  return PO_BOX.test(value);
}

export type StreetCheck = { readonly ok: true; readonly street: string } | { readonly ok: false; readonly error: OwnerAddressErrorCode };

/** The owner's street, checked: not empty, not a PO box, not a phone number alone, not too long. */
export function checkOwnerStreet(raw: unknown): StreetCheck {
  const street = cleanLine(raw);
  if (street === "") return { ok: false, error: "street_empty" };
  if (street.length > STREET_MAX) return { ok: false, error: "street_too_long" };
  if (isPoBox(street)) return { ok: false, error: "street_po_box" };
  // A street names a street: at least two letters in a row. A phone number,
  // a lone number or punctuation is not one.
  if (!/[a-z]{2}/i.test(street)) return { ok: false, error: "street_invalid" };
  return { ok: true, street };
}
