import { describe, expect, it } from "vitest";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, periodRange } from "./allowance";

describe("change request allowance", () => {
  it("keeps the tier constants promised on the account page", () => {
    expect(CHANGE_REQUEST_ALLOWANCE.foundation).toMatchObject({ limit: 1, period: "quarter", turnaroundBusinessDays: 5 });
    expect(CHANGE_REQUEST_ALLOWANCE.growth).toMatchObject({ limit: 2, period: "month", turnaroundBusinessDays: 5 });
    expect(CHANGE_REQUEST_ALLOWANCE.command).toMatchObject({ limit: 4, period: "month", turnaroundBusinessDays: 5 });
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
});
