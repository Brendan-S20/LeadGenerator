/**
 * Operator console times, in Eastern. Brendan works in ET, so every time an
 * operator page shows is shown in America/Detroit with an "ET" suffix, in the
 * format the Requests inbox set (#243): "Nov 16, 9:00 AM ET". Day words such
 * as "Today" are decided in the same zone. Instants are still compared as
 * instants; only what is shown, and which calendar day it falls on, is zoned.
 */

export const OPS_ZONE = "America/Detroit";

const STAMP = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: OPS_ZONE });
const CLOCK = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: OPS_ZONE });
const PARTS = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", timeZone: OPS_ZONE });

/** "Nov 16, 9:00 AM ET", or the input unchanged when it is not a time. */
export function etStamp(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${STAMP.format(new Date(t))} ET` : iso;
}

function etParts(ms: number): { y: number; m: number; d: number; h: number } {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) };
}

/** "2026-11-13": the calendar day an instant falls on in Eastern. */
export function etDay(ms: number): string {
  const { y, m, d } = etParts(ms);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The instant the operator's day ends: the next midnight in Eastern. */
export function endOfEtDay(now: Date): number {
  const { y, m, d } = etParts(now.getTime());
  // Midnight Eastern is 04:00 or 05:00 UTC; daylight time changes at 2 AM, so exactly one fits.
  for (const h of [4, 5]) {
    const t = Date.UTC(y, m - 1, d + 1, h);
    if (etParts(t).h === 0) return t;
  }
  return Date.UTC(y, m - 1, d + 1, 5);
}

/** A due time: "Today, 9:30 PM ET" on the operator's day, else "Nov 13, 9:30 PM ET". */
export function etDueWords(due: string | null, now: Date): string {
  if (due === null) return "No due date";
  const t = Date.parse(due);
  if (!Number.isFinite(t)) return due;
  if (etDay(t) === etDay(now.getTime())) return `Today, ${CLOCK.format(new Date(t))} ET`;
  return etStamp(due);
}
