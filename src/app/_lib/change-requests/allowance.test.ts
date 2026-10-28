import { describe, expect, it } from "vitest";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, changeRequestDueState, periodRange, subtractBusinessDays } from "./allowance";

describe("change request allowance", () => {
  it("keeps the tier constants promised on the account page", () => {
    expect(CHANGE_REQUEST_ALLOWANCE.foundation).toMatchObject({ limit: 1, period: "quarter", turnaroundBusinessDays: 5 });
    expect(CHANGE_REQUEST_ALLOWANCE.growth).toMatchObject({ limit: 2, period: "month", turnaroundBusinessDays: 3 });
    expect(CHANGE_REQUEST_ALLOWANCE.command).toMatchObject({ limit: 4, period: "month", turnaroundBusinessDays: 2 });
  });

  it("uses calendar quarters for Foundation and months for Growth and Command", () => {
    const now = new Date("2026-10-13T12:00:00.000Z");
    expect(periodRange("foundation", now)).toEqual({
      from: new Date("2026-10-01T00:00:00.000Z"),
      to: new Date("2027-01-01T00:00:00.000Z"),
      label: "2026 Q4",
    });
    expect(periodRange("growth", now)).toEqual({
      from: new Date("2026-10-01T00:00:00.000Z"),
      to: new Date("2026-11-01T00:00:00.000Z"),
      label: "2026-10",
    });
  });

  it("adds business days without counting Saturday or Sunday", () => {
    expect(businessDayDueDate(new Date("2026-10-13T15:00:00.000Z"), "foundation").toISOString()).toBe("2026-10-20T15:00:00.000Z");
    expect(businessDayDueDate(new Date("2026-10-16T15:00:00.000Z"), "foundation").toISOString()).toBe("2026-10-23T15:00:00.000Z");
  });

  it("dates Growth 3 and Command 2 business days out, skipping the weekend", () => {
    // Thursday 2026-10-22.
    const thursday = new Date("2026-10-22T15:00:00.000Z");
    expect(businessDayDueDate(thursday, "growth").toISOString()).toBe("2026-10-27T15:00:00.000Z");
    expect(businessDayDueDate(thursday, "command").toISOString()).toBe("2026-10-26T15:00:00.000Z");
    // Friday 2026-10-23.
    const friday = new Date("2026-10-23T15:00:00.000Z");
    expect(businessDayDueDate(friday, "growth").toISOString()).toBe("2026-10-28T15:00:00.000Z");
    expect(businessDayDueDate(friday, "command").toISOString()).toBe("2026-10-27T15:00:00.000Z");
    // A Saturday request counts from Monday as the first business day.
    expect(businessDayDueDate(new Date("2026-10-24T15:00:00.000Z"), "command").toISOString()).toBe("2026-10-27T15:00:00.000Z");
    // Monday to Wednesday has no weekend in it.
    expect(businessDayDueDate(new Date("2026-10-26T15:00:00.000Z"), "growth").toISOString()).toBe("2026-10-29T15:00:00.000Z");
  });

  it("counts back over a weekend", () => {
    expect(subtractBusinessDays(new Date("2026-10-26T15:00:00.000Z"), 1).toISOString()).toBe("2026-10-23T15:00:00.000Z");
    expect(subtractBusinessDays(new Date("2026-10-28T15:00:00.000Z"), 2).toISOString()).toBe("2026-10-26T15:00:00.000Z");
  });

  it("flags a request one business day from due, and late once the due time passes", () => {
    const due = new Date("2026-10-26T15:00:00.000Z"); // Monday
    expect(changeRequestDueState(due, new Date("2026-10-23T14:59:00.000Z"))).toBe("on_time");
    expect(changeRequestDueState(due, new Date("2026-10-23T15:00:00.000Z"))).toBe("due_soon");
    // Still flagged across the weekend, never cleared by it.
    expect(changeRequestDueState(due, new Date("2026-10-25T09:00:00.000Z"))).toBe("due_soon");
    expect(changeRequestDueState(due, new Date("2026-10-26T15:00:00.000Z"))).toBe("late");
  });
});
