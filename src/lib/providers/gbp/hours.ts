import { GBP_WEEK_DAYS, type GbpHours, type GbpWeekDay } from "../types";

/**
 * Hours between the confirmed record's notation and Google's `regularHours`
 * (issue #64). The record writes `"8:00-17:00"` or `"closed"` per day. Google
 * writes a list of periods, each an open day and time and a close day and time.
 *
 * Only what both sides can say exactly is converted: one period a day, opening
 * and closing on the same day. Split shifts and overnight hours return null,
 * and a sync refuses to write a field it cannot convert exactly.
 */

const GOOGLE_DAY: Readonly<Record<GbpWeekDay, string>> = {
  mon: "MONDAY",
  tue: "TUESDAY",
  wed: "WEDNESDAY",
  thu: "THURSDAY",
  fri: "FRIDAY",
  sat: "SATURDAY",
  sun: "SUNDAY",
};

const OUR_DAY: Readonly<Record<string, GbpWeekDay>> = Object.fromEntries(
  Object.entries(GOOGLE_DAY).map(([ours, google]) => [google, ours as GbpWeekDay]),
);

/** Long day names the record sometimes carries, to the short keys. */
const DAY_ALIASES: Readonly<Record<string, GbpWeekDay>> = {
  mon: "mon", monday: "mon",
  tue: "tue", tues: "tue", tuesday: "tue",
  wed: "wed", wednesday: "wed",
  thu: "thu", thur: "thu", thurs: "thu", thursday: "thu",
  fri: "fri", friday: "fri",
  sat: "sat", saturday: "sat",
  sun: "sun", sunday: "sun",
};

export interface GoogleTime {
  hours?: number;
  minutes?: number;
}

export interface GooglePeriod {
  openDay: string;
  openTime?: GoogleTime;
  closeDay: string;
  closeTime?: GoogleTime;
}

const RANGE = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/;

function minutesOf(h: number, m: number): number | null {
  if (h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m !== 0)) return null;
  return h * 60 + m;
}

function hhmm(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** One day's value to minutes, `"closed"` to null, anything else to undefined (not convertible). */
function parseDay(value: string): { open: number; close: number } | null | undefined {
  if (/^\s*closed\s*$/i.test(value)) return null;
  const m = RANGE.exec(value);
  if (!m) return undefined;
  const open = minutesOf(Number(m[1]), Number(m[2]));
  const close = minutesOf(Number(m[3]), Number(m[4]));
  if (open === null || close === null || close <= open) return undefined;
  return { open, close };
}

/**
 * The record's hours (any day-name spelling) to the canonical map, every day
 * present, `"closed"` for a missing day. Null when any day is not convertible.
 */
export function normalizeHours(hours: Readonly<Record<string, string>>): Required<GbpHours> | null {
  const out: Partial<Record<GbpWeekDay, string>> = {};
  for (const [key, value] of Object.entries(hours)) {
    const day = DAY_ALIASES[key.trim().toLowerCase()];
    if (!day || out[day] !== undefined) return null;
    const parsed = parseDay(value);
    if (parsed === undefined) return null;
    out[day] = parsed === null ? "closed" : `${hhmm(parsed.open)}-${hhmm(parsed.close)}`;
  }
  for (const day of GBP_WEEK_DAYS) out[day] ??= "closed";
  return out as Required<GbpHours>;
}

export function hoursToPeriods(hours: Required<GbpHours>): GooglePeriod[] {
  const periods: GooglePeriod[] = [];
  for (const day of GBP_WEEK_DAYS) {
    const parsed = parseDay(hours[day]);
    if (!parsed) continue;
    const time = (t: number): GoogleTime => ({ hours: Math.floor(t / 60), minutes: t % 60 });
    periods.push({ openDay: GOOGLE_DAY[day], openTime: time(parsed.open), closeDay: GOOGLE_DAY[day], closeTime: time(parsed.close) });
  }
  return periods;
}

/** The periods as one string that two different schedules never share, whatever order Google lists them in. */
export function periodsSignature(periods: readonly GooglePeriod[]): string {
  const at = (t: GoogleTime | undefined) => (t?.hours ?? 0) * 60 + (t?.minutes ?? 0);
  return JSON.stringify(periods.map((p) => `${p.openDay} ${at(p.openTime)} ${p.closeDay} ${at(p.closeTime)}`).sort());
}

/** Google's periods to the canonical map. Null for split or overnight hours, which a sync leaves alone. */
export function periodsToHours(periods: readonly GooglePeriod[]): Required<GbpHours> | null {
  const out: Partial<Record<GbpWeekDay, string>> = {};
  for (const p of periods) {
    const day = OUR_DAY[p.openDay];
    if (!day || p.closeDay !== p.openDay || out[day] !== undefined) return null;
    const open = minutesOf(p.openTime?.hours ?? 0, p.openTime?.minutes ?? 0);
    const close = minutesOf(p.closeTime?.hours ?? 0, p.closeTime?.minutes ?? 0);
    if (open === null || close === null || close <= open) return null;
    out[day] = `${hhmm(open)}-${hhmm(close)}`;
  }
  for (const day of GBP_WEEK_DAYS) out[day] ??= "closed";
  return out as Required<GbpHours>;
}
