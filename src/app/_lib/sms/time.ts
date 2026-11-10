/**
 * Issue #12: business-local days and hours. The spike alert counts a day in
 * the business's own zone, and quiet hours read the recipient's local hour.
 * A US local number gives no reliable zone for the person who texts it, so
 * the recipient's zone is taken as the business's (a local trade's
 * customers are local); recorded in ADR-0050.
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

/** 9 PM to 8 AM local: no text that is not a reply. */
export const QUIET_START_HOUR = 21;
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
