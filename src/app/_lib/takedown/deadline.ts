import { endOfEtDay, etDay } from "@/app/_lib/ops/et-time";
import type { TakedownRequestRow } from "@/lib/providers/db";

/**
 * Issue #41, the approved prospect notice: "We take it down within 1
 * business day." A whole-site or text request makes the site noindex the
 * moment it is logged (`submitTakedown`); removal is the operator's Take
 * offline. Issue #257: a photo request leaves the site up and indexed, and
 * the named photo shows as a plain placeholder from the moment it is logged
 * (when it resolves, within the automatic hold cap); ops then removes it
 * for good or restores it. Every scope has the same deadline, so a request
 * still open past it has to be visible. This is the deadline rule, the one
 * function the Work queue, Home, /ops/takedowns and the overdue alert all
 * read, so they cannot disagree.
 *
 * Issue #250: business days are counted in Eastern (`OPS_ZONE`,
 * America/Detroit), the zone a business reading the notice lives in. A
 * request is due by the end of the next Eastern business day after the
 * Eastern calendar day it arrived on: Thursday 7:30 PM ET is due by the end
 * of Friday ET, and Friday evening, Saturday or Sunday are due by the end of
 * Monday ET. Monday to Friday are business days; Saturday and Sunday are
 * not. Holidays are not counted (a US holiday is a business day) unless
 * Legal decides they should be. The due instant is the last millisecond of
 * that Eastern day, 11:59:59.999 PM ET, so it is shown on the right day and
 * a request turns overdue at Eastern midnight. Stored `received_at` instants
 * are unchanged; only this count moved from UTC to Eastern.
 */

export const TAKEDOWN_BUSINESS_DAYS = 1;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The last instant of the Eastern business day `days` business days after the Eastern day `at` falls on. */
function endOfEtBusinessDaysAfter(at: Date, days: number): Date {
  // "2026-11-13" read as a civil date on a UTC calendar: its weekday is the Eastern weekday of that date.
  let civil = Date.parse(`${etDay(at.getTime())}T00:00:00.000Z`);
  let left = days;
  while (left > 0) {
    civil += DAY_MS;
    const weekday = new Date(civil).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  // 17:00 UTC is noon or 1 PM Eastern, always inside that Eastern date.
  return new Date(endOfEtDay(new Date(civil + 17 * 60 * 60 * 1000)) - 1);
}

/** The instant by which an open request must be honored: the end of the next Eastern business day. */
export function takedownDueAt(receivedAt: Date): Date {
  return endOfEtBusinessDaysAfter(receivedAt, TAKEDOWN_BUSINESS_DAYS);
}

export type TakedownUrgency = "resolved" | "overdue" | "open";

/** Overdue once the deadline has passed and the request is still open. */
export function takedownUrgency(row: Pick<TakedownRequestRow, "receivedAt" | "resolvedAt">, now: Date): TakedownUrgency {
  if (row.resolvedAt !== null) return "resolved";
  return now.getTime() > takedownDueAt(new Date(row.receivedAt)).getTime() ? "overdue" : "open";
}

/** Open requests past their deadline, oldest first. */
export function overdueTakedowns<T extends Pick<TakedownRequestRow, "receivedAt" | "resolvedAt">>(rows: readonly T[], now: Date): T[] {
  return rows.filter((r) => takedownUrgency(r, now) === "overdue").sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0));
}

/** "3 business days late" for the row's wait past its deadline, whole Eastern business days, at least 1. */
export function overdueLabel(row: Pick<TakedownRequestRow, "receivedAt">, now: Date): string {
  let days = 0;
  let cursor = takedownDueAt(new Date(row.receivedAt));
  while (endOfEtBusinessDaysAfter(cursor, 1).getTime() <= now.getTime()) {
    cursor = endOfEtBusinessDaysAfter(cursor, 1);
    days += 1;
  }
  const late = Math.max(1, days);
  return `${late} business day${late === 1 ? "" : "s"} late`;
}
