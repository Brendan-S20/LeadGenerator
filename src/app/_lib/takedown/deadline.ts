import { addBusinessDays } from "@/app/_lib/change-requests/allowance";
import type { TakedownRequestRow } from "@/lib/providers/db";

/**
 * Issue #41, the approved prospect notice: "We take it down within 1
 * business day." The site is noindex the moment a request is logged
 * (`submitTakedown`); removal is the operator's Take offline, so a request
 * still open past its deadline has to be visible. This is the deadline
 * rule, shared by /ops/takedowns and the overview's needs-attention queue.
 * Business days skip Saturday and Sunday (`addBusinessDays`), the same count
 * the change request allowance uses. Holidays are not counted, and the
 * weekday edges are midnight UTC, which is 7 PM ET in winter (EST) and 8 PM
 * ET in summer (EDT), so the weekend runs Friday evening to Sunday evening
 * ET. Near those edges the deadline can differ from an Eastern calendar
 * count in both directions: a request on Friday evening ET (already
 * Saturday UTC) is due Sunday evening ET, a day early; a request on
 * Thursday evening ET (already Friday UTC) is also due Sunday evening ET,
 * two days later than the Friday evening an Eastern count gives. Only the
 * shown times are in ET (#248); this rule still counts in UTC.
 */

export const TAKEDOWN_BUSINESS_DAYS = 1;

/** The instant by which an open request must be honored. */
export function takedownDueAt(receivedAt: Date): Date {
  return addBusinessDays(receivedAt, TAKEDOWN_BUSINESS_DAYS);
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

/** "3 business days late" for the row's wait past its deadline, whole business days, at least 1. */
export function overdueLabel(row: Pick<TakedownRequestRow, "receivedAt">, now: Date): string {
  let days = 0;
  let cursor = takedownDueAt(new Date(row.receivedAt));
  while (addBusinessDays(cursor, 1).getTime() <= now.getTime()) {
    cursor = addBusinessDays(cursor, 1);
    days += 1;
  }
  const late = Math.max(1, days);
  return `${late} business day${late === 1 ? "" : "s"} late`;
}
