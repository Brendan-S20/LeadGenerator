import type { BusinessFacts } from "@/lib/schemas/site";
import { formatField, LINES_MAX, TEXT_MAX } from "./fact-edit";

/**
 * Structured fact inputs for the business record's Facts tab (issue #170):
 * hours day by day (open and close, or closed), service areas one per box,
 * services as a name and an optional description, licenses as a kind and an
 * optional number. Before, each was one free text box with a line format to
 * remember.
 *
 * The inputs turn into the same per-field text the fact edit act already
 * takes (`f_<field>`, `planFactEdit` in `fact-edit.ts`, ADR-0039), so the
 * ledger row, the typed-slug confirm, the source rule and the INV-9 order are
 * unchanged. What this adds is the check BEFORE the save: a time that is not
 * a time, a day that closes before it opens, a blank name beside a filled-in
 * description, and any duplicate, each refused with its own message and
 * nothing written.
 *
 * Pure. `structuredFields` reads the posted form; the write handler calls it
 * with the record's current facts.
 */

export const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekDay = (typeof WEEK)[number];

export const DAY_LABEL: Readonly<Record<WeekDay, string>> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** The fields this module draws as structured inputs. */
export const STRUCTURED_FIELDS = ["hours", "serviceArea", "services", "licenses"] as const;
export type StructuredField = (typeof STRUCTURED_FIELDS)[number];

/** How many blank rows the form adds under a list's current items, so an operator can add without JavaScript. */
export const BLANK_ROWS = 3;

/** A day as the form shows it. `keep` holds a stored value the inputs cannot express (for example "no-heat calls only"). */
export type DayMode = "open" | "closed" | "none" | "keep";

export interface DayValue {
  readonly mode: DayMode;
  /** "HH:MM", 24 hour, for `open`. */
  readonly open: string;
  readonly close: string;
  /** The stored text, for `keep`. */
  readonly kept: string | null;
}

export type StructuredError =
  | "hours_missing_time"
  | "hours_bad_time"
  | "hours_order"
  | "hours_bad_mode"
  | "area_bad"
  | "area_duplicate"
  | "service_bad"
  | "service_duplicate"
  | "license_bad"
  | "license_duplicate"
  | "too_many";

export const STRUCTURED_ERROR_TEXT: Readonly<Record<StructuredError, string>> = {
  hours_missing_time: "Nothing saved. A day marked open needs both an opening and a closing time.",
  hours_bad_time: "Nothing saved. A time is not a real time of day. Use the time picker, or type it as 08:30.",
  hours_order: "Nothing saved. A day closes at or before it opens. Hours that run past midnight are not supported here.",
  hours_bad_mode: "Nothing saved. Pick open, closed or not listed for each day.",
  area_bad: "Nothing saved. A service area has characters a place name does not use, or is too long.",
  area_duplicate: "Nothing saved. The same service area is listed twice.",
  service_bad: "Nothing saved. A service needs a name (a description alone is not enough), and the name cannot contain a colon.",
  service_duplicate: "Nothing saved. The same service is listed twice.",
  license_bad: "Nothing saved. A license needs a kind (a number alone is not enough), and the number uses only letters, digits, spaces, dots, slashes and dashes.",
  license_duplicate: "Nothing saved. The same license is listed twice.",
  too_many: "Nothing saved. A list has more items than the record holds.",
};

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const STORED_RANGE = /^(\d{1,2}):(\d{2})\s*(?:-|to)\s*(\d{1,2}):(\d{2})$/i;
const PLACE = /^[\p{L}][\p{L}\p{M} .'-]*$/u;
const LICENSE_NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ./-]*$/;
const PLACE_MAX = 60;
const LICENSE_NUMBER_MAX = 40;

function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

/** Case and spacing ignored, for the duplicate checks. */
function dupKey(value: string): string {
  return oneLine(value).toLowerCase();
}

function minutes(t: string): number | null {
  const m = TIME.exec(t.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function hhmm(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** The weekday a stored hours key names (`mon`, `Monday`, `TUE`), or null. */
export function weekDayOf(key: string): WeekDay | null {
  const k = key.trim().toLowerCase().slice(0, 3);
  return (WEEK as readonly string[]).includes(k) ? (k as WeekDay) : null;
}

/** A stored day value read as open minutes, closed, or null when it is anything else. */
function storedDay(value: string): { open: number; close: number } | "closed" | null {
  const v = value.trim();
  if (/^closed$/i.test(v)) return "closed";
  const m = STORED_RANGE.exec(v);
  if (!m) return null;
  const open = Number(m[1]) * 60 + Number(m[2]);
  const close = Number(m[3]) * 60 + Number(m[4]);
  if (Number(m[2]) > 59 || Number(m[4]) > 59 || open >= 24 * 60 || close > 24 * 60) return null;
  return { open, close };
}

/**
 * Whether the stored hours can be drawn day by day: every key names a
 * different weekday. A record with another key (a holiday line, say) keeps
 * the old one-box editor for hours, so nothing it holds is dropped.
 */
export function hoursStructurable(hours: Readonly<Record<string, string>> | undefined): boolean {
  if (!hours) return true;
  const seen = new Set<WeekDay>();
  for (const key of Object.keys(hours)) {
    const day = weekDayOf(key);
    if (day === null || seen.has(day)) return false;
    seen.add(day);
  }
  return true;
}

/** Each weekday's inputs, from the stored hours. */
export function daysOf(hours: Readonly<Record<string, string>> | undefined): Readonly<Record<WeekDay, DayValue>> {
  const out = {} as Record<WeekDay, DayValue>;
  for (const day of WEEK) out[day] = { mode: "none", open: "", close: "", kept: null };
  for (const [key, value] of Object.entries(hours ?? {})) {
    const day = weekDayOf(key);
    if (day === null) continue;
    const parsed = storedDay(value);
    out[day] =
      parsed === "closed"
        ? { mode: "closed", open: "", close: "", kept: null }
        : parsed === null
          ? { mode: "keep", open: "", close: "", kept: oneLine(value) }
          : { mode: "open", open: hhmm(parsed.open), close: hhmm(parsed.close % (24 * 60)), kept: null };
  }
  return out;
}

export type StructuredParse =
  | { readonly ok: true; readonly submitted: Readonly<Partial<Record<StructuredField, string>>> }
  | { readonly ok: false; readonly error: StructuredError; readonly field: StructuredField };

/** The fields the form drew structured (its `s_fields` list), in our order. */
export function structuredFieldsOf(raw: string | null): StructuredField[] {
  const named = new Set((raw ?? "").split(",").map((s) => s.trim()));
  return STRUCTURED_FIELDS.filter((f) => named.has(f));
}

interface FormLike {
  get(name: string): string | null;
  getAll(name: string): string[];
}

/** The hours text for `planFactEdit`, or an error. Unchanged hours come back exactly as `formatField` shows them. */
export function hoursText(form: FormLike, current: BusinessFacts): { ok: true; text: string } | { ok: false; error: StructuredError } {
  const before = daysOf(current.hours);
  const next: Array<[WeekDay, string]> = [];
  for (const day of WEEK) {
    const mode = form.get(`s_hours_${day}_mode`) ?? "none";
    if (mode === "none") continue;
    if (mode === "closed") {
      next.push([day, "closed"]);
      continue;
    }
    if (mode === "keep") {
      const kept = before[day].kept;
      if (kept === null) return { ok: false, error: "hours_bad_mode" };
      next.push([day, kept]);
      continue;
    }
    if (mode !== "open") return { ok: false, error: "hours_bad_mode" };
    const openRaw = (form.get(`s_hours_${day}_open`) ?? "").trim();
    const closeRaw = (form.get(`s_hours_${day}_close`) ?? "").trim();
    if (openRaw === "" || closeRaw === "") return { ok: false, error: "hours_missing_time" };
    const open = minutes(openRaw);
    const close = minutes(closeRaw);
    if (open === null || close === null) return { ok: false, error: "hours_bad_time" };
    if (close <= open) return { ok: false, error: "hours_order" };
    // Issue #485: saved as HH:MM, so a picked 06:00 to 12:00 stays clear 24
    // hour time and reaches the site's markup ("6:00-12:00" would not).
    next.push([day, `${hhmm(open)}-${hhmm(close)}`]);
  }
  // Untouched hours stay byte for byte what the record holds, so they are not an edit.
  if (sameHours(before, next)) return { ok: true, text: formatField(current, "hours") };
  return { ok: true, text: next.map(([day, value]) => `${day}: ${value}`).join("\n") };
}

function sameHours(before: Readonly<Record<WeekDay, DayValue>>, next: ReadonlyArray<[WeekDay, string]>): boolean {
  const after = new Map(next);
  for (const day of WEEK) {
    const b = before[day];
    const a = after.get(day);
    if (b.mode === "none") {
      if (a !== undefined) return false;
      continue;
    }
    if (a === undefined) return false;
    if (b.mode === "keep") {
      if (a !== b.kept) return false;
      continue;
    }
    const parsed = storedDay(a);
    if (b.mode === "closed" ? parsed !== "closed" : parsed === null || parsed === "closed" || hhmm(parsed.open) !== b.open || hhmm(parsed.close) !== b.close) return false;
  }
  return true;
}

/** The service areas, one per box: blanks dropped, each a place name, no duplicates. */
export function areasText(form: FormLike): { ok: true; text: string } | { ok: false; error: StructuredError } {
  const items = form.getAll("s_area").map(oneLine).filter((v) => v !== "");
  if (items.length > LINES_MAX) return { ok: false, error: "too_many" };
  const seen = new Set<string>();
  for (const item of items) {
    if (item.length > PLACE_MAX || !PLACE.test(item)) return { ok: false, error: "area_bad" };
    const key = dupKey(item);
    if (seen.has(key)) return { ok: false, error: "area_duplicate" };
    seen.add(key);
  }
  return { ok: true, text: items.join("\n") };
}

/** Pairs two repeated inputs by position: a row with both blank is dropped. */
function pairs(form: FormLike, a: string, b: string): Array<[string, string]> {
  const left = form.getAll(a);
  const right = form.getAll(b);
  const out: Array<[string, string]> = [];
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = oneLine(left[i] ?? "");
    const y = oneLine(right[i] ?? "");
    if (x !== "" || y !== "") out.push([x, y]);
  }
  return out;
}

/** Services as `Name: description` lines: a name on every row, no colon in a name, no name twice. */
export function servicesText(form: FormLike): { ok: true; text: string } | { ok: false; error: StructuredError } {
  const rows = pairs(form, "s_service_name", "s_service_desc");
  if (rows.length > LINES_MAX) return { ok: false, error: "too_many" };
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const [name, desc] of rows) {
    if (name === "" || name.includes(":") || name.length + desc.length + 2 > TEXT_MAX) return { ok: false, error: "service_bad" };
    const key = dupKey(name);
    if (seen.has(key)) return { ok: false, error: "service_duplicate" };
    seen.add(key);
    lines.push(desc ? `${name}: ${desc}` : name);
  }
  return { ok: true, text: lines.join("\n") };
}

/** Licenses as `Kind: number` lines: a kind on every row, a number of license characters, no license twice. */
export function licensesText(form: FormLike): { ok: true; text: string } | { ok: false; error: StructuredError } {
  const rows = pairs(form, "s_license_kind", "s_license_number");
  if (rows.length > LINES_MAX) return { ok: false, error: "too_many" };
  const seenPair = new Set<string>();
  const seenNumber = new Set<string>();
  const lines: string[] = [];
  for (const [kind, number] of rows) {
    if (kind === "" || kind.includes(":") || kind.length > TEXT_MAX) return { ok: false, error: "license_bad" };
    if (number !== "" && (number.length > LICENSE_NUMBER_MAX || !LICENSE_NUMBER.test(number))) return { ok: false, error: "license_bad" };
    const pairKey = `${dupKey(kind)}|${dupKey(number)}`;
    // The same number twice is one license listed twice, whatever kind each row says.
    if (seenPair.has(pairKey) || (number !== "" && seenNumber.has(dupKey(number)))) return { ok: false, error: "license_duplicate" };
    seenPair.add(pairKey);
    if (number !== "") seenNumber.add(dupKey(number));
    lines.push(number ? `${kind}: ${number}` : kind);
  }
  return { ok: true, text: lines.join("\n") };
}

/**
 * The structured inputs the form drew, as the `f_<field>` text the fact edit
 * act takes, or the first problem. A field the form did not draw structured
 * is not in the result, so its own text box (if any) stands.
 */
export function structuredFields(form: FormLike, current: BusinessFacts): StructuredParse {
  const submitted: Partial<Record<StructuredField, string>> = {};
  for (const field of structuredFieldsOf(form.get("s_fields"))) {
    const result =
      field === "hours"
        ? hoursText(form, current)
        : field === "serviceArea"
          ? areasText(form)
          : field === "services"
            ? servicesText(form)
            : licensesText(form);
    if (!result.ok) return { ok: false, error: result.error, field };
    submitted[field] = result.text;
  }
  return { ok: true, submitted };
}
