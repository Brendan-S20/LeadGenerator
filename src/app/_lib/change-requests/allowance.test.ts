import { describe, expect, it } from "vitest";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, changeRequestDueState, periodRange } from "./allowance";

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

  it("gives Growth 3 business days and Command 2, skipping the weekend", () => {
    // Tuesday: no weekend in range.
    const tue = new Date("2026-10-13T15:00:00.000Z");
    expect(businessDayDueDate(tue, "growth").toISOString()).toBe("2026-10-16T15:00:00.000Z");
    expect(businessDayDueDate(tue, "command").toISOString()).toBe("2026-10-15T15:00:00.000Z");
    // Thursday: Growth crosses the weekend to Tuesday, Command to Monday.
    const thu = new Date("2026-10-15T15:00:00.000Z");
    expect(businessDayDueDate(thu, "growth").toISOString()).toBe("2026-10-20T15:00:00.000Z");
    expect(businessDayDueDate(thu, "command").toISOString()).toBe("2026-10-19T15:00:00.000Z");
    // Saturday: the clock starts Monday.
    const sat = new Date("2026-10-17T15:00:00.000Z");
    expect(businessDayDueDate(sat, "growth").toISOString()).toBe("2026-10-21T15:00:00.000Z");
    expect(businessDayDueDate(sat, "command").toISOString()).toBe("2026-10-20T15:00:00.000Z");
  });

  it("flags a request late past due and due soon within one business day", () => {
    const due = new Date("2026-10-19T15:00:00.000Z"); // Monday
    expect(changeRequestDueState(due, new Date("2026-10-15T15:00:00.000Z"))).toBe("on_track");
    // From Friday morning on, Monday is the next business day.
    expect(changeRequestDueState(due, new Date("2026-10-16T08:00:00.000Z"))).toBe("due_soon");
    // Saturday too: Monday is still the next business day.
    expect(changeRequestDueState(due, new Date("2026-10-17T20:00:00.000Z"))).toBe("due_soon");
    expect(changeRequestDueState(due, new Date("2026-10-19T15:00:00.000Z"))).toBe("due_soon");
    expect(changeRequestDueState(due, new Date("2026-10-19T15:00:01.000Z"))).toBe("late");
  });
});
