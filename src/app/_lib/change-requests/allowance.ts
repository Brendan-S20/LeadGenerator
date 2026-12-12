import { DEFAULT_TIME_ZONE } from "@/lib/geo/us-states";
import type { TierId } from "@/lib/providers/billing";
import { wallClockToInstant } from "@/lib/social/zoned-time";

export type ChangeRequestPeriod = "quarter" | "month";

export interface ChangeRequestAllowance {
  readonly limit: number;
  readonly period: ChangeRequestPeriod;
  readonly turnaroundBusinessDays: number;
}

export const CHANGE_REQUEST_ALLOWANCE: Readonly<Record<TierId, ChangeRequestAllowance>> = Object.freeze({
  foundation: Object.freeze({ limit: 1, period: "quarter", turnaroundBusinessDays: 5 }),
  growth: Object.freeze({ limit: 2, period: "month", turnaroundBusinessDays: 3 }),
  command: Object.freeze({ limit: 4, period: "month", turnaroundBusinessDays: 2 }),
});

export function periodRange(tier: TierId, now: Date): { from: Date; to: Date; label: string } {
  const allowance = CHANGE_REQUEST_ALLOWANCE[tier];
  const year = now.getUTCFullYear();
  if (allowance.period === "month") {
    const month = now.getUTCMonth();
    return {
      from: new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)),
      to: new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0)),
      label: `${year}-${String(month + 1).padStart(2, "0")}`,
    };
  }
  const quarter = Math.floor(now.getUTCMonth() / 3);
  return {
    from: new Date(Date.UTC(year, quarter * 3, 1, 0, 0, 0, 0)),
    to: new Date(Date.UTC(year, quarter * 3 + 3, 1, 0, 0, 0, 0)),
    label: `${year} Q${quarter + 1}`,
  };
}

export function addBusinessDays(start: Date, days: number): Date {
  const due = new Date(start.getTime());
  let left = days;
  while (left > 0) {
    due.setUTCDate(due.getUTCDate() + 1);
    const day = due.getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return due;
}

/**
 * N weekdays after `from`'s date on the calendar of `timeZone`, at the same
 * local time. US clocks change on Sundays, never on the weekday landed on.
 */
function zonedBusinessDaysLater(from: Date, days: number, timeZone: string): Date {
  const local = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(from)
      .map((p) => [p.type, Number(p.value)]),
  );
  const noon = new Date(Date.UTC(local.year!, local.month! - 1, local.day!, 12));
  const day = addBusinessDays(noon, days).toISOString().slice(0, 10);
  const clock = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
  const later = wallClockToInstant(`${day}T${clock}`, timeZone)!;
  return new Date(later.getTime() + (from.getTime() % 60_000));
}

/** The tier's turnaround counted from the request on the owner's calendar (issue #620). */
export function businessDayDueDate(requestedAt: Date, tier: TierId, timeZone: string = DEFAULT_TIME_ZONE): Date {
  return zonedBusinessDaysLater(requestedAt, CHANGE_REQUEST_ALLOWANCE[tier].turnaroundBusinessDays, timeZone);
}

/**
 * Where an open request stands against its due date (issue #63). Late once the
 * due instant has passed. Due soon when one more business day from now, on the
 * owner's calendar (issue #622), reaches the due instant, so a request due
 * Monday is flagged on Friday.
 */
export type ChangeRequestUrgency = "late" | "due_soon" | "on_track";

export function changeRequestUrgency(dueAt: Date, now: Date, timeZone: string = DEFAULT_TIME_ZONE): ChangeRequestUrgency {
  if (now.getTime() > dueAt.getTime()) return "late";
  if (zonedBusinessDaysLater(now, 1, timeZone).getTime() >= dueAt.getTime()) return "due_soon";
  return "on_track";
}
