import { describe, expect, it } from "vitest";
import { etDay, etStamp } from "@/app/_lib/ops/et-time";
import { overdueLabel, overdueTakedowns, takedownDueAt, takedownUrgency, TAKEDOWN_BUSINESS_DAYS } from "./deadline";

/**
 * Issue #41: the 1 business day take-down deadline, with weekends skipped.
 * Issue #250: counted in Eastern (America/Detroit), due by the end of the next
 * Eastern business day. In November 2026 Eastern is EST (UTC-5), so the end of
 * an Eastern day is 04:59:59.999 UTC the next UTC day; in EDT it is 03:59:59.999.
 */

const row = (receivedAt: string, resolvedAt: string | null = null) => ({ receivedAt, resolvedAt });
const due = (iso: string) => takedownDueAt(new Date(iso));
const etDue = (iso: string) => {
  const d = due(iso);
  return `${etDay(d.getTime())} ${etStamp(d.toISOString())}`;
};

describe("the take-down deadline, counted in Eastern business days (#250)", () => {
  it("is the end of the next Eastern business day", () => {
    expect(TAKEDOWN_BUSINESS_DAYS).toBe(1);
    // Tuesday Nov 10, 3 PM ET: due by the end of Wednesday Nov 11 ET.
    expect(due("2026-11-10T20:00:00.000Z").toISOString()).toBe("2026-11-12T04:59:59.999Z");
    expect(etDue("2026-11-10T20:00:00.000Z")).toBe("2026-11-11 Nov 11, 11:59 PM ET");
    // Monday Nov 16, 12:30 AM ET (Monday 05:30 UTC): due by the end of Tuesday ET.
    expect(etDue("2026-11-16T05:30:00.000Z")).toBe("2026-11-17 Nov 17, 11:59 PM ET");
  });

  it("Thursday 7:30 PM ET is due by the end of Friday ET, not Sunday evening (the UTC bug)", () => {
    // Thursday Nov 12, 7:30 PM EST is Friday 00:30 UTC. The UTC count gave Monday 00:30 UTC, Sunday 7:30 PM ET.
    expect(due("2026-11-13T00:30:00.000Z").toISOString()).toBe("2026-11-14T04:59:59.999Z");
    expect(etDue("2026-11-13T00:30:00.000Z")).toBe("2026-11-13 Nov 13, 11:59 PM ET");
  });

  it("Friday 7:30 PM ET is due by the end of Monday ET, not Sunday evening", () => {
    // Friday Nov 13, 7:30 PM EST is Saturday 00:30 UTC. The UTC count gave Monday 00:30 UTC, Sunday 7:30 PM ET.
    expect(due("2026-11-14T00:30:00.000Z").toISOString()).toBe("2026-11-17T04:59:59.999Z");
    expect(etDue("2026-11-14T00:30:00.000Z")).toBe("2026-11-16 Nov 16, 11:59 PM ET");
    // Friday morning ET is due by the end of Monday ET too.
    expect(etDue("2026-11-13T15:00:00.000Z")).toBe("2026-11-16 Nov 16, 11:59 PM ET");
  });

  it("Saturday and Sunday requests are due by the end of Monday ET", () => {
    expect(etDue("2026-11-14T09:00:00.000Z")).toBe("2026-11-16 Nov 16, 11:59 PM ET"); // Saturday 4 AM ET
    expect(etDue("2026-11-15T23:00:00.000Z")).toBe("2026-11-16 Nov 16, 11:59 PM ET"); // Sunday 6 PM ET
    // Sunday 11:30 PM ET is already Monday 04:30 UTC, still a Sunday request in Eastern.
    expect(etDue("2026-11-16T04:30:00.000Z")).toBe("2026-11-16 Nov 16, 11:59 PM ET");
  });

  it("spans the EDT to EST change weekend (Sunday Nov 1, 2026)", () => {
    // Friday Oct 30, 7:30 PM EDT (23:30 UTC): due by the end of Monday Nov 2, now EST.
    expect(due("2026-10-30T23:30:00.000Z").toISOString()).toBe("2026-11-03T04:59:59.999Z");
    expect(etDue("2026-10-30T23:30:00.000Z")).toBe("2026-11-02 Nov 2, 11:59 PM ET");
    // Saturday Oct 31, 9 PM EDT: same deadline.
    expect(due("2026-11-01T01:00:00.000Z").toISOString()).toBe("2026-11-03T04:59:59.999Z");
    // Thursday Oct 29, 7:30 PM EDT (23:30 UTC, still Thursday in UTC): due by the end of Friday Oct 30 EDT.
    expect(due("2026-10-29T23:30:00.000Z").toISOString()).toBe("2026-10-31T03:59:59.999Z");
    // Thursday Oct 29, 8:30 PM EDT (Friday 00:30 UTC): the same Friday deadline.
    expect(due("2026-10-30T00:30:00.000Z").toISOString()).toBe("2026-10-31T03:59:59.999Z");
    const r = row("2026-10-30T23:30:00.000Z");
    expect(takedownUrgency(r, new Date("2026-11-03T04:59:59.999Z"))).toBe("open");
    expect(takedownUrgency(r, new Date("2026-11-03T05:00:00.000Z"))).toBe("overdue");
  });

  it("spans the EST to EDT change weekend (Sunday Mar 8, 2026)", () => {
    // Friday Mar 6, 7:30 PM EST (Saturday 00:30 UTC): due by the end of Monday Mar 9, now EDT.
    expect(due("2026-03-07T00:30:00.000Z").toISOString()).toBe("2026-03-10T03:59:59.999Z");
    expect(etDue("2026-03-07T00:30:00.000Z")).toBe("2026-03-09 Mar 9, 11:59 PM ET");
    // Thursday Mar 5, 7:30 PM EST (Friday 00:30 UTC): due by the end of Friday Mar 6 EST.
    expect(due("2026-03-06T00:30:00.000Z").toISOString()).toBe("2026-03-07T04:59:59.999Z");
    // Sunday Mar 8, 10 AM EDT: due by the end of Monday Mar 9.
    expect(due("2026-03-08T14:00:00.000Z").toISOString()).toBe("2026-03-10T03:59:59.999Z");
    const r = row("2026-03-07T00:30:00.000Z");
    expect(takedownUrgency(r, new Date("2026-03-10T03:59:59.999Z"))).toBe("open");
    expect(takedownUrgency(r, new Date("2026-03-10T04:00:00.000Z"))).toBe("overdue");
  });

  it("an open request is open until Eastern midnight after its due day, then overdue; a resolved one is neither", () => {
    const thursday = row("2026-11-13T00:30:00.000Z"); // Thursday 7:30 PM ET
    expect(takedownUrgency(thursday, new Date("2026-11-14T04:59:59.999Z"))).toBe("open"); // Friday 11:59:59 PM ET
    expect(takedownUrgency(thursday, new Date("2026-11-14T05:00:00.000Z"))).toBe("overdue"); // Saturday 12 AM ET
    // Under the UTC rule it stayed open until Sunday 7:30 PM ET.
    expect(takedownUrgency(thursday, new Date("2026-11-15T12:00:00.000Z"))).toBe("overdue");
    const friday = row("2026-11-14T00:30:00.000Z"); // Friday 7:30 PM ET
    // Under the UTC rule it was overdue from Sunday 7:30 PM ET; now it is open through Monday ET.
    expect(takedownUrgency(friday, new Date("2026-11-16T01:00:00.000Z"))).toBe("open"); // Sunday 8 PM ET
    expect(takedownUrgency(friday, new Date("2026-11-17T04:59:59.999Z"))).toBe("open");
    expect(takedownUrgency(friday, new Date("2026-11-17T05:00:00.000Z"))).toBe("overdue");
    expect(takedownUrgency(row("2026-11-13T00:30:00.000Z", "2026-11-13T08:00:00.000Z"), new Date("2026-11-20T00:00:00.000Z"))).toBe("resolved");
  });

  it("lists the overdue open requests oldest first, and words how late each is in Eastern business days", () => {
    const now = new Date("2026-11-18T12:00:00.000Z"); // Wednesday Nov 18, 7 AM ET
    const rows = [row("2026-11-16T09:00:00.000Z"), row("2026-11-10T20:00:00.000Z"), row("2026-11-17T20:00:00.000Z"), row("2026-11-09T09:00:00.000Z", "2026-11-10T09:00:00.000Z")];
    // Monday 4 AM ET is due by the end of Tuesday ET: overdue. Tuesday 3 PM ET is due by the end of Wednesday: open.
    expect(overdueTakedowns(rows, now).map((r) => r.receivedAt)).toEqual(["2026-11-10T20:00:00.000Z", "2026-11-16T09:00:00.000Z"]);
    // Due end of Wed Nov 11; Thu, Fri, Mon, Tue have all ended since.
    expect(overdueLabel(row("2026-11-10T20:00:00.000Z"), now)).toBe("4 business days late");
    expect(overdueLabel(row("2026-11-16T09:00:00.000Z"), now)).toBe("1 business day late");
    // Thursday evening request, now Monday 10 AM ET: due end of Friday, Monday has not ended.
    expect(overdueLabel(row("2026-11-13T00:30:00.000Z"), new Date("2026-11-16T15:00:00.000Z"))).toBe("1 business day late");
    // Tuesday 10 AM ET: Monday has ended.
    expect(overdueLabel(row("2026-11-13T00:30:00.000Z"), new Date("2026-11-17T15:00:00.000Z"))).toBe("1 business day late");
    // Wednesday 10 AM ET: Monday and Tuesday have ended.
    expect(overdueLabel(row("2026-11-13T00:30:00.000Z"), new Date("2026-11-18T15:00:00.000Z"))).toBe("2 business days late");
  });
});
