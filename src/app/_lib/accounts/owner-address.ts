import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { normalizeState } from "@/lib/geo/us-states";
import { licenseRuleFor, ruleStateName, type StateLicenseRule } from "@/lib/industry/state-rules";
import type { BusinessFacts } from "@/lib/schemas/site";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import {
  loadProspect as loadProspectFromStore,
  loadProspectVertical,
  readServedSite,
  saveProspect as saveProspectToStore,
  type ProspectRecord,
} from "@/app/_lib/sites/store";
import { ownerEnteredRows, ownerEnteredStoreFor, type OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { CITY_MAX, OWNER_ADDRESS_ATTEST_LINE, STREET_MAX, type OwnerAddressErrorCode } from "./owner-address-copy";

/**
 * Issue #227, the owner address step (spec comment 6920721437, Brendan
 * approved 2026-11-16). Framework free: the server action reads the session
 * and the form and calls `saveOwnerAddress`; the page reads `ownerAddressView`.
 *
 * WHO SEES IT. A tenant whose state has a license display rule for its pack
 * whose `requires` names `streetAddress` (today Michigan, trades_replacement,
 * rule `mi-builder`, R 338.1532(1)), and only while `business_facts.street`
 * is empty. Driven from `STATE_LICENSE_RULES`, so a new state rule that needs
 * the street picks it up with no change here.
 *
 * WHAT IS STORED. The street the owner typed, on the tenant's facts
 * (`business_facts.street`), and the city or ZIP only when the record has
 * none. Never from a discovery guess, a suggestion or a sample: the only
 * source is this form, and a sample tenant is refused before any read. One
 * typed-provenance audit row per field is written BEFORE the facts, so no
 * owner-entered value lands without its row. A street already on record is
 * never overwritten here; a wrong one goes through the facts step's report.
 *
 * The site then shows it where it already shows an address (the footer and
 * the contact block), with the licensed name and license number, and the QA
 * gate's INV-11 address finding clears on the next build.
 */

/** The state rule that needs a street address for this record and pack, or null. */
export function streetRuleFor(facts: Pick<BusinessFacts, "region">, pack: PackId | null | undefined): StateLicenseRule | null {
  if (!pack) return null;
  const rule = licenseRuleFor(normalizeState(facts.region), pack);
  return rule && rule.requires.includes("streetAddress") ? rule : null;
}

const blank = (value: string | null | undefined) => (value ?? "").trim() === "";

export type OwnerAddressView =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "needed";
      /** "Michigan". */
      readonly stateName: string;
      readonly citation: string;
      /** On record, or null when the step must ask for it. */
      readonly city: string | null;
      readonly region: string;
      readonly postalCode: string | null;
    }
  | { readonly kind: "saved"; readonly street: string };

/** What the step shows for this record and pack. `saved`: the rule applies and a street is on record. */
export function ownerAddressView(facts: BusinessFacts | null | undefined, pack: PackId | null | undefined): OwnerAddressView {
  if (!facts) return { kind: "hidden" };
  const rule = streetRuleFor(facts, pack);
  if (!rule) return { kind: "hidden" };
  if (!blank(facts.street)) return { kind: "saved", street: facts.street!.trim() };
  const state = normalizeState(facts.region)!;
  return {
    kind: "needed",
    stateName: ruleStateName(state),
    citation: rule.citation,
    city: blank(facts.city) ? null : facts.city!.trim(),
    region: state,
    postalCode: blank(facts.postalCode) ? null : facts.postalCode!.trim(),
  };
}

const isPackId = (v: unknown): v is PackId => typeof v === "string" && (PACK_IDS as readonly string[]).includes(v);

/**
 * The tenant's pack: the one its record names (`tenants.vertical`), else the
 * one the served site was planned on. Null when neither says, and then the
 * step does not show (the QA gate still holds the rule on every build).
 */
export async function ownerPackOf(slug: string): Promise<PackId | null> {
  const vertical = await loadProspectVertical(slug).catch(() => null);
  if (isPackId(vertical)) return vertical;
  const served = await readServedSite(slug).catch(() => null);
  const pack = served?.inputs?.plan.pack;
  return isPackId(pack) ? pack : null;
}

// ------------------------------------------------------------- validation

export { STREET_MAX, CITY_MAX };

/** Control characters out, runs of space to one, trimmed. */
export function cleanLine(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
}

/**
 * A PO box in any of its usual spellings: "PO Box 12", "P.O. Box", "P O B",
 * "POB 12", "Post Office Box", "Box 12", "PMB 4", a private or postal mail
 * box, a PO drawer, a lock box, "General Delivery". A street that merely
 * contains the letters ("Box Elder Rd", "Pobst Ave") is not one.
 */
const PO_BOX =
  /\b(?:p\s*\.?\s*o\s*\.?\s*b(?:ox|\.)?|pob|post\s*office\s*(?:box|drawer)?|p\s*\.?\s*o\s*\.?\s*drawer|box\s*#?\s*\d+|pmb|private\s+mail\s*box|postal\s+box|lock\s*box|general\s+delivery)(?=$|[\s#.,:\d])/i;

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

const ZIP = /^\d{5}(?:-\d{4})?$/;

// ------------------------------------------------------------------ the act

export interface OwnerAddressDeps {
  readonly loadProspect?: (slug: string) => Promise<ProspectRecord | null>;
  readonly saveProspect?: (record: ProspectRecord) => Promise<void>;
  /** The tenant's pack, as `/account` resolves it. */
  readonly loadPack?: (slug: string) => Promise<PackId | null>;
  /** The guarded ledger; null is postgres without the provider table. Defaults to `ownerEnteredStoreFor()`. */
  readonly store?: OwnerEnteredStore | null;
  readonly now?: () => Date;
}

export interface OwnerAddressInput {
  readonly street: unknown;
  /** Read only when the record has no city. */
  readonly city?: unknown;
  /** Read only when the record has no ZIP. */
  readonly postalCode?: unknown;
  /** The signed-in owner's account id, from the session. */
  readonly accountId: string;
}

export type OwnerAddressResult =
  | { readonly ok: true }
  /** Nothing to do: the rule does not apply, or a street is already on record. Nothing written. */
  | { readonly ok: false; readonly error: "not_needed" }
  | { readonly ok: false; readonly error: OwnerAddressErrorCode };

/**
 * Saves the owner's street (and a missing city or ZIP) to the facts, with its
 * audit rows first. Refused, with nothing written, when the step does not
 * apply, the street is already on record, a value fails its check, or the
 * ledger cannot be written.
 */
export async function saveOwnerAddress(slug: string, input: OwnerAddressInput, deps: OwnerAddressDeps = {}): Promise<OwnerAddressResult> {
  refuseSampleTenant(slug, "claim");
  if (typeof input.accountId !== "string" || input.accountId.trim() === "") return { ok: false, error: "address_unavailable" };

  let prospect: ProspectRecord | null;
  let pack: PackId | null;
  try {
    prospect = await (deps.loadProspect ?? ((s: string) => loadProspectFromStore(s)))(slug);
    pack = await (deps.loadPack ?? ownerPackOf)(slug);
  } catch {
    return { ok: false, error: "address_unavailable" };
  }
  if (!prospect) return { ok: false, error: "address_unavailable" };
  refuseSampleTenant(slug, "claim", prospect.facts);
  const view = ownerAddressView(prospect.facts, pack);
  if (view.kind !== "needed") return { ok: false, error: "not_needed" };

  const street = checkOwnerStreet(input.street);
  if (!street.ok) return street;
  const values: { street: string; city?: string; postalCode?: string } = { street: street.street };
  if (view.city === null) {
    const city = cleanLine(input.city);
    if (city === "" || city.length > CITY_MAX || !/[a-z]{2}/i.test(city) || isPoBox(city)) return { ok: false, error: "city_missing" };
    values.city = city;
  }
  if (view.postalCode === null) {
    const zip = cleanLine(input.postalCode);
    if (!ZIP.test(zip)) return { ok: false, error: "zip_invalid" };
    values.postalCode = zip;
  }

  const store = "store" in deps ? (deps.store ?? null) : ownerEnteredStoreFor();
  if (!store) return { ok: false, error: "address_unavailable" };
  const now = (deps.now ?? (() => new Date()))();
  try {
    await store.insert(slug, ownerEnteredRows(values, { actor: input.accountId, wording: OWNER_ADDRESS_ATTEST_LINE, now }));
    await (deps.saveProspect ?? ((r: ProspectRecord) => saveProspectToStore(r)))({
      ...prospect,
      facts: { ...prospect.facts, ...values },
    });
  } catch {
    return { ok: false, error: "address_unavailable" };
  }
  return { ok: true };
}
