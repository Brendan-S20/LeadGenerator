/**
 * The fifty states plus DC: two letter code, name, and the time zone owner
 * facing times use (ADR-0033). A state that spans zones uses its most
 * populous one, so Texas reads Central and Tennessee reads Central.
 *
 * Pure data and pure helpers. Client forms, the intake schema, the QA gate
 * and the extractor all read this one list.
 */

export interface UsState {
  code: string;
  name: string;
  timeZone: string;
}

export const US_STATE_LIST = [
  { code: "AL", name: "Alabama", timeZone: "America/Chicago" },
  { code: "AK", name: "Alaska", timeZone: "America/Anchorage" },
  { code: "AZ", name: "Arizona", timeZone: "America/Phoenix" },
  { code: "AR", name: "Arkansas", timeZone: "America/Chicago" },
  { code: "CA", name: "California", timeZone: "America/Los_Angeles" },
  { code: "CO", name: "Colorado", timeZone: "America/Denver" },
  { code: "CT", name: "Connecticut", timeZone: "America/New_York" },
  { code: "DE", name: "Delaware", timeZone: "America/New_York" },
  { code: "DC", name: "District of Columbia", timeZone: "America/New_York" },
  { code: "FL", name: "Florida", timeZone: "America/New_York" },
  { code: "GA", name: "Georgia", timeZone: "America/New_York" },
  { code: "HI", name: "Hawaii", timeZone: "Pacific/Honolulu" },
  { code: "ID", name: "Idaho", timeZone: "America/Boise" },
  { code: "IL", name: "Illinois", timeZone: "America/Chicago" },
  { code: "IN", name: "Indiana", timeZone: "America/Indiana/Indianapolis" },
  { code: "IA", name: "Iowa", timeZone: "America/Chicago" },
  { code: "KS", name: "Kansas", timeZone: "America/Chicago" },
  { code: "KY", name: "Kentucky", timeZone: "America/New_York" },
  { code: "LA", name: "Louisiana", timeZone: "America/Chicago" },
  { code: "ME", name: "Maine", timeZone: "America/New_York" },
  { code: "MD", name: "Maryland", timeZone: "America/New_York" },
  { code: "MA", name: "Massachusetts", timeZone: "America/New_York" },
  { code: "MI", name: "Michigan", timeZone: "America/Detroit" },
  { code: "MN", name: "Minnesota", timeZone: "America/Chicago" },
  { code: "MS", name: "Mississippi", timeZone: "America/Chicago" },
  { code: "MO", name: "Missouri", timeZone: "America/Chicago" },
  { code: "MT", name: "Montana", timeZone: "America/Denver" },
  { code: "NE", name: "Nebraska", timeZone: "America/Chicago" },
  { code: "NV", name: "Nevada", timeZone: "America/Los_Angeles" },
  { code: "NH", name: "New Hampshire", timeZone: "America/New_York" },
  { code: "NJ", name: "New Jersey", timeZone: "America/New_York" },
  { code: "NM", name: "New Mexico", timeZone: "America/Denver" },
  { code: "NY", name: "New York", timeZone: "America/New_York" },
  { code: "NC", name: "North Carolina", timeZone: "America/New_York" },
  { code: "ND", name: "North Dakota", timeZone: "America/Chicago" },
  { code: "OH", name: "Ohio", timeZone: "America/New_York" },
  { code: "OK", name: "Oklahoma", timeZone: "America/Chicago" },
  { code: "OR", name: "Oregon", timeZone: "America/Los_Angeles" },
  { code: "PA", name: "Pennsylvania", timeZone: "America/New_York" },
  { code: "RI", name: "Rhode Island", timeZone: "America/New_York" },
  { code: "SC", name: "South Carolina", timeZone: "America/New_York" },
  { code: "SD", name: "South Dakota", timeZone: "America/Chicago" },
  { code: "TN", name: "Tennessee", timeZone: "America/Chicago" },
  { code: "TX", name: "Texas", timeZone: "America/Chicago" },
  { code: "UT", name: "Utah", timeZone: "America/Denver" },
  { code: "VT", name: "Vermont", timeZone: "America/New_York" },
  { code: "VA", name: "Virginia", timeZone: "America/New_York" },
  { code: "WA", name: "Washington", timeZone: "America/Los_Angeles" },
  { code: "WV", name: "West Virginia", timeZone: "America/New_York" },
  { code: "WI", name: "Wisconsin", timeZone: "America/Chicago" },
  { code: "WY", name: "Wyoming", timeZone: "America/Denver" },
] as const satisfies ReadonlyArray<UsState>;

export type UsStateCode = (typeof US_STATE_LIST)[number]["code"];

export const US_STATE_CODES = US_STATE_LIST.map((s) => s.code) as [UsStateCode, ...UsStateCode[]];

/** The zone for a business with no state, or one we cannot read. */
export const DEFAULT_TIME_ZONE = "America/New_York";

const BY_CODE = new Map<string, UsState>(US_STATE_LIST.map((s) => [s.code, s]));
const BY_NAME = new Map<string, UsStateCode>(US_STATE_LIST.map((s) => [s.name.toLowerCase(), s.code]));

/** "mi", "MI", "Michigan", " michigan " to "MI". Anything else to null. */
export function normalizeState(raw: string | null | undefined): UsStateCode | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().replace(/\s+/g, " ");
  if (v.length === 0) return null;
  const upper = v.toUpperCase();
  if (BY_CODE.has(upper)) return upper as UsStateCode;
  return BY_NAME.get(v.toLowerCase()) ?? null;
}

const ENDING_ZIP = /\s\d{5}(-\d{4})?$/;

/** "Kansas 66101" and "KS 66101-1234" end in a ZIP code; "Kansas" and "66101" alone do not. */
export function endsWithZip(part: string): boolean {
  return ENDING_ZIP.test(part.trim());
}

/** "OH", "oh", "O.H.", "OH 43604" to "OH"; anything else (a full name too) to null. */
export function stateCodeOf(part: string): UsStateCode | null {
  const v = part.replace(/\./g, "").trim().replace(ENDING_ZIP, "").trim();
  return /^[a-z]{2}$/i.test(v) ? normalizeState(v) : null;
}

/** Issue #926: what follows a town's comma, as a code or a full name, with or without a ZIP ("Kansas 66101" to "KS"). */
export function stateAfterTown(tail: string): UsStateCode | null {
  return stateCodeOf(tail) ?? normalizeState(tail.trim().replace(ENDING_ZIP, ""));
}

/**
 * Issue #928: the first three digits of each state's ZIP codes, as inclusive
 * ranges. Only used to tell a state from a town of the same name, so the few
 * codes that cross a state line are left out: a missing one reads as "not
 * sure". Manhattan (100 to 102) is left out of New York on purpose, because
 * "New York 10001" is a city in its own state.
 */
const ZIP_PREFIXES: Record<UsStateCode, ReadonlyArray<readonly [number, number]>> = {
  AL: [[350, 369]],
  AK: [[995, 999]],
  AZ: [[850, 865]],
  AR: [[716, 729]],
  CA: [[900, 961]],
  CO: [[800, 816]],
  CT: [[60, 69]],
  DE: [[197, 199]],
  DC: [[200, 200], [202, 205]],
  FL: [[320, 349]],
  GA: [[300, 319], [398, 399]],
  HI: [[967, 968]],
  ID: [[832, 838]],
  IL: [[600, 629]],
  IN: [[460, 479]],
  IA: [[500, 528]],
  KS: [[660, 679]],
  KY: [[400, 427]],
  LA: [[700, 714]],
  ME: [[39, 49]],
  MD: [[206, 219]],
  MA: [[10, 27]],
  MI: [[480, 499]],
  MN: [[550, 567]],
  MS: [[386, 397]],
  MO: [[630, 658]],
  MT: [[590, 599]],
  NE: [[680, 693]],
  NV: [[889, 898]],
  NH: [[30, 38]],
  NJ: [[70, 89]],
  NM: [[870, 884]],
  NY: [[103, 149]],
  NC: [[270, 289]],
  ND: [[580, 588]],
  OH: [[430, 459]],
  OK: [[730, 732], [734, 749]],
  OR: [[970, 979]],
  PA: [[150, 196]],
  RI: [[28, 29]],
  SC: [[290, 299]],
  SD: [[570, 577]],
  TN: [[370, 385]],
  TX: [[750, 799]],
  UT: [[840, 847]],
  VT: [[50, 59]],
  VA: [[201, 201], [220, 246]],
  WA: [[980, 994]],
  WV: [[247, 268]],
  WI: [[530, 549]],
  WY: [[820, 831]],
};

/** "Kansas 66061" to true. "Wyoming 49509" (a town in Michigan) and "Kansas" alone to false. */
export function isStateWithItsOwnZip(part: string): boolean {
  if (!endsWithZip(part)) return false;
  const state = stateAfterTown(part);
  const zip = part.trim().split(/\s+/).pop() ?? "";
  const prefix = Number(zip.slice(0, 3));
  return state !== null && ZIP_PREFIXES[state].some(([from, to]) => prefix >= from && prefix <= to);
}

/**
 * Issue #540: each place once, in the order given. Blank entries are dropped,
 * and a repeat (compared trimmed, spaces collapsed, case blind) keeps the
 * first spelling. "Saginaw" and "Saginaw, TX" stay two places. Used where a
 * stored `serviceArea` is drawn, so a town saved twice is never listed twice.
 */
export function distinctPlaces(places: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const place of places) {
    const key = place.trim().replace(/\s+/g, " ").toLowerCase();
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    out.push(place.trim());
  }
  return out;
}

/**
 * Issue #522: the town alone ("Toledo, OH" to "Toledo"). Town pages, their
 * quality checks (issue #524) and the footer all read bare town names.
 */
export function townName(town: string): string {
  const comma = town.lastIndexOf(",");
  if (comma <= 0) return town;
  const tail = town.slice(comma + 1);
  return stateAfterTown(tail) !== null ? town.slice(0, comma).trim().replace(/\s+/g, " ") : town;
}

export function isStateCode(raw: string): raw is UsStateCode {
  return BY_CODE.has(raw);
}

/** "MI" to "Michigan". Null for anything that is not a code. */
export function stateName(code: string | null | undefined): string | null {
  return (code && BY_CODE.get(code)?.name) || null;
}

/** "TX" to "America/Chicago". Unknown or missing to Eastern. */
export function timeZoneForState(code: string | null | undefined): string {
  return (code && BY_CODE.get(code)?.timeZone) || DEFAULT_TIME_ZONE;
}

/**
 * The zone owner facing times use for a business: its `business_facts.region`
 * read as a state, Eastern when there is none or it is not a state (ADR-0033).
 */
export function ownerTimeZone(region: string | null | undefined): string {
  return timeZoneForState(normalizeState(region));
}
