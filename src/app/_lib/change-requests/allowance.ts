import type { TierId } from "@/lib/providers/billing";

export type ChangeRequestPeriod = "quarter" | "month";

export interface ChangeRequestAllowance {
  readonly limit: number;
  readonly period: ChangeRequestPeriod;
  readonly turnaroundBusinessDays: number;
}

export const CHANGE_REQUEST_ALLOWANCE: Readonly<Record<TierId, ChangeRequestAllowance>> = Object.freeze({
  foundation: Object.freeze({ limit: 1, period: "quarter", turnaroundBusinessDays: 5 }),
  // Issue #63: the Growth and Command card lines promise 3 and 2 business days.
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

export function subtractBusinessDays(end: Date, days: number): Date {
  const start = new Date(end.getTime());
  let left = days;
  while (left > 0) {
    start.setUTCDate(start.getUTCDate() - 1);
    const day = start.getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return start;
}

export function businessDayDueDate(requestedAt: Date, tier: TierId): Date {
  return addBusinessDays(requestedAt, CHANGE_REQUEST_ALLOWANCE[tier].turnaroundBusinessDays);
}

/**
 * Where an open request stands against its due date (issue #63). `late` once
 * the due instant has passed; `due_soon` when it falls within one business day
 * of `now` (the ops alert); `on_time` otherwise. Weekends are skipped; public
 * holidays are not modeled.
 */
export type ChangeRequestDueState = "on_time" | "due_soon" | "late";

export function changeRequestDueState(dueAt: Date, now: Date): ChangeRequestDueState {
  if (now.getTime() >= dueAt.getTime()) return "late";
  // Counted back from the due date, so the flag never clears over a weekend.
  if (now.getTime() >= subtractBusinessDays(dueAt, 1).getTime()) return "due_soon";
  return "on_time";
}
