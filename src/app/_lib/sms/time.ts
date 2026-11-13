/**
 * Issue #12: local days and hours. The spike alert counts a day in the
 * business's own zone. Quiet hours are read in the recipient's zone, which
 * `recipient-zone.ts` derives from their area code.
 */

export function localDay(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function localHour(at: Date, timeZone: string): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(at);
  return Number.parseInt(h, 10) % 24;
}

/**
 * 8 PM to 8 AM local: no text to a business's customer that is not a reply.
 * Brendan, Nov 10 2026 9:50 AM ET: quiet hours start at 8 PM (FTSA), as the
 * compliance review recommended. Owner alerts are outside S6 (Brendan, Nov
 * 12 2026 11:01 PM ET) and never ask this.
 */
export const QUIET_START_HOUR = 20;
export const QUIET_END_HOUR = 8;

export function inQuietHours(at: Date, timeZone: string): boolean {
  const h = localHour(at, timeZone);
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
}

/** `YYYY-MM-DD` of the day `n` days before `day`. */
export function daysBefore(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
