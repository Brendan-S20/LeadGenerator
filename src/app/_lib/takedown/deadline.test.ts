import { describe, expect, it } from "vitest";
import { overdueLabel, overdueTakedowns, takedownDueAt, takedownUrgency, TAKEDOWN_BUSINESS_DAYS } from "./deadline";

/** Issue #41: the 1 business day take-down deadline, with weekends skipped. */

const row = (receivedAt: string, resolvedAt: string | null = null) => ({ receivedAt, resolvedAt });

describe("the take-down deadline", () => {
  it("is 1 business day after the request, skipping Saturday and Sunday", () => {
    expect(TAKEDOWN_BUSINESS_DAYS).toBe(1);
    // Tuesday 2026-11-10 20:00Z: due Wednesday at the same time.
    expect(takedownDueAt(new Date("2026-11-10T20:00:00.000Z")).toISOString()).toBe("2026-11-11T20:00:00.000Z");
    // Friday 2026-11-13: due Monday.
    expect(takedownDueAt(new Date("2026-11-13T15:00:00.000Z")).toISOString()).toBe("2026-11-16T15:00:00.000Z");
    // Saturday: due Monday too.
    expect(takedownDueAt(new Date("2026-11-14T09:00:00.000Z")).toISOString()).toBe("2026-11-16T09:00:00.000Z");
  });

  it("an open request is open until the deadline passes, then overdue; a resolved one is neither", () => {
    const r = row("2026-11-10T20:00:00.000Z");
    expect(takedownUrgency(r, new Date("2026-11-11T19:59:59.000Z"))).toBe("open");
    expect(takedownUrgency(r, new Date("2026-11-11T20:00:00.000Z"))).toBe("open");
    expect(takedownUrgency(r, new Date("2026-11-11T20:00:01.000Z"))).toBe("overdue");
    expect(takedownUrgency(row("2026-11-10T20:00:00.000Z", "2026-11-11T08:00:00.000Z"), new Date("2026-11-20T00:00:00.000Z"))).toBe("resolved");
    const friday = row("2026-11-13T15:00:00.000Z");
    expect(takedownUrgency(friday, new Date("2026-11-15T12:00:00.000Z"))).toBe("open");
    expect(takedownUrgency(friday, new Date("2026-11-16T15:00:01.000Z"))).toBe("overdue");
  });

  it("lists the overdue open requests oldest first, and words how late each is in business days", () => {
    const now = new Date("2026-11-18T12:00:00.000Z");
    const rows = [row("2026-11-16T09:00:00.000Z"), row("2026-11-10T20:00:00.000Z"), row("2026-11-17T20:00:00.000Z"), row("2026-11-09T09:00:00.000Z", "2026-11-10T09:00:00.000Z")];
    expect(overdueTakedowns(rows, now).map((r) => r.receivedAt)).toEqual(["2026-11-10T20:00:00.000Z", "2026-11-16T09:00:00.000Z"]);
    expect(overdueLabel(row("2026-11-10T20:00:00.000Z"), now)).toBe("4 business days late");
    expect(overdueLabel(row("2026-11-16T09:00:00.000Z"), now)).toBe("1 business day late");
    expect(overdueLabel(row("2026-11-17T09:00:00.000Z"), new Date("2026-11-18T09:00:01.000Z"))).toBe("1 business day late");
  });

  // #248: the rule counts weekdays in UTC, so near UTC midnight it differs from an Eastern count.
  // This pins what the comment in deadline.ts says; the rule itself is unchanged.
  it("counts weekdays in UTC: Thursday and Friday evening ET requests are both due Sunday evening ET", () => {
    // Thursday Nov 12, 8 PM ET (EST) is Friday 01:00 UTC: due Monday 01:00 UTC, Sunday 8 PM ET.
    expect(takedownDueAt(new Date("2026-11-13T01:00:00.000Z")).toISOString()).toBe("2026-11-16T01:00:00.000Z");
    // Friday Nov 13, 8 PM ET is Saturday 01:00 UTC: also due Monday 01:00 UTC.
    expect(takedownDueAt(new Date("2026-11-14T01:00:00.000Z")).toISOString()).toBe("2026-11-16T01:00:00.000Z");
  });
});
