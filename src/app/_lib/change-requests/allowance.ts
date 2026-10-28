import type { TierId } from "@/lib/providers/billing";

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

export function businessDayDueDate(requestedAt: Date, tier: TierId): Date {
  return addBusinessDays(requestedAt, CHANGE_REQUEST_ALLOWANCE[tier].turnaroundBusinessDays);
}

/**
 * Where an open request stands against its due date (issue #63). "late" is
 * past due; "due_soon" is due by the end of the next business day (UTC), the
 * point at which ops is alerted; "on_track" is everything else.
 */
export type ChangeRequestDueState = "late" | "due_soon" | "on_track";

export function changeRequestDueState(dueAt: Date, now: Date): ChangeRequestDueState {
  if (now.getTime() > dueAt.getTime()) return "late";
  const nextBusinessDayEnd = addBusinessDays(now, 1);
  nextBusinessDayEnd.setUTCHours(23, 59, 59, 999);
  if (dueAt.getTime() <= nextBusinessDayEnd.getTime()) return "due_soon";
  return "on_track";
}
