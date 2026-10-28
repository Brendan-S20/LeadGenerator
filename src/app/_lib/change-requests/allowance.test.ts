import { describe, expect, it } from "vitest";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, changeRequestUrgency, periodRange } from "./allowance";
import { PRICING_PAGE, TIER_LINEUPS, tierLineup } from "@/app/_lib/billing/copy";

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

  it("dates Growth 3 and Command 2 business days out, skipping the weekend (issue #63)", () => {
    // Tuesday: no weekend in the way.
    const tue = new Date("2026-10-13T15:00:00.000Z");
    expect(businessDayDueDate(tue, "growth").toISOString()).toBe("2026-10-16T15:00:00.000Z");
    expect(businessDayDueDate(tue, "command").toISOString()).toBe("2026-10-15T15:00:00.000Z");
    // Friday: Saturday and Sunday do not count.
    const fri = new Date("2026-10-16T15:00:00.000Z");
    expect(businessDayDueDate(fri, "growth").toISOString()).toBe("2026-10-21T15:00:00.000Z");
    expect(businessDayDueDate(fri, "command").toISOString()).toBe("2026-10-20T15:00:00.000Z");
    // Sent on a Saturday: the clock starts with Monday.
    const sat = new Date("2026-10-17T15:00:00.000Z");
    expect(businessDayDueDate(sat, "growth").toISOString()).toBe("2026-10-21T15:00:00.000Z");
    expect(businessDayDueDate(sat, "command").toISOString()).toBe("2026-10-20T15:00:00.000Z");
    expect(businessDayDueDate(sat, "foundation").toISOString()).toBe("2026-10-23T15:00:00.000Z");
  });

  it("flags a request one business day from due, and late once the due instant passes", () => {
    const due = new Date("2026-10-16T15:00:00.000Z");
    expect(changeRequestUrgency(due, new Date("2026-10-14T15:00:00.000Z"))).toBe("on_track");
    expect(changeRequestUrgency(due, new Date("2026-10-15T15:00:00.000Z"))).toBe("due_soon");
    expect(changeRequestUrgency(due, due)).toBe("due_soon");
    expect(changeRequestUrgency(due, new Date("2026-10-16T15:00:01.000Z"))).toBe("late");
    // Due Monday: Friday afternoon is already one business day out.
    const monday = new Date("2026-10-19T15:00:00.000Z");
    expect(changeRequestUrgency(monday, new Date("2026-10-16T16:00:00.000Z"))).toBe("due_soon");
    expect(changeRequestUrgency(monday, new Date("2026-10-15T14:00:00.000Z"))).toBe("on_track");
  });

  it("sells the same counts and turnaround the allowance enforces, with no Coming soon on them", () => {
    const words: Record<number, string> = { 1: "One", 2: "Two", 4: "Four" };
    for (const tier of ["growth", "command"] as const) {
      const a = CHANGE_REQUEST_ALLOWANCE[tier];
      const text = `${words[a.limit]} changes a month within ${a.turnaroundBusinessDays} business days`;
      expect(TIER_LINEUPS[tier].features.find((f) => f.text === text)).toMatchObject({ key: true });
      expect(TIER_LINEUPS[tier].features.find((f) => f.text === text)?.notBuilt).toBeUndefined();
      expect(tierLineup(tier).features.find((f) => f.text === text)?.tag ?? null).toBeNull();
    }
    const foundation = CHANGE_REQUEST_ALLOWANCE.foundation;
    expect(TIER_LINEUPS.foundation.features.map((f) => f.text)).toContain(
      `One change a quarter, done by us within ${foundation.turnaroundBusinessDays} business days`,
    );
    const rows = PRICING_PAGE.groups.flatMap((g) => g.rows);
    expect(rows.find((r) => r.label === "Changes done by us")?.cells).toEqual({ foundation: "1 a quarter", growth: "2 a month", command: "4 a month" });
    expect(rows.find((r) => r.label === "Turnaround")?.cells).toEqual({
      foundation: `${CHANGE_REQUEST_ALLOWANCE.foundation.turnaroundBusinessDays} business days`,
      growth: `${CHANGE_REQUEST_ALLOWANCE.growth.turnaroundBusinessDays} business days`,
      command: `${CHANGE_REQUEST_ALLOWANCE.command.turnaroundBusinessDays} business days`,
    });
  });
});
