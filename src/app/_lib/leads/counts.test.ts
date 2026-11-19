import { describe, expect, it } from "vitest";
import { emptySubscription } from "@/app/_lib/billing/store";
import { inMemoryLeadStore, type LeadInsert } from "./store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { LEAD_WEEK_FALLBACK_TIME_ZONE, opsLeadCounts, ownerLeadCountVisible, ownerWeeklyCounts, weekStart } from "./counts";

/**
 * The honest count (ADR-0028 decision 8; compliance ll1, Part 1, the count's
 * definition): stored requests since publish, minus those the owner marked as
 * not a request, by week, weeks with zero shown. /ops sees counts only.
 * LC-K2 as amended by the row 20 ruling (issue #35, Oct 17, 2026): weeks are
 * cut on Monday 00:00 in the business's own zone (`ownerTimeZone`, from its
 * state), Eastern when the state is unknown (ADR-0033).
 */

const at = (iso: string) => new Date(iso);
const lead = (receivedAt: string): LeadInsert => ({
  pack: "trades_replacement",
  formVersion: "a".repeat(64),
  name: "Ana",
  phone: "6165550142",
  email: null,
  message: null,
  extra: {},
  receivedAt: at(receivedAt),
});

describe("owner weekly counts", () => {
  it("with no zone given, weeks start Monday 00:00 US Eastern, the fallback, across the DST change", () => {
    expect(LEAD_WEEK_FALLBACK_TIME_ZONE).toBe("America/New_York");
    expect(LEAD_WEEK_FALLBACK_TIME_ZONE).toBe(ownerTimeZone(undefined));
    // Thursday Oct 1, EDT: the week began Monday Sep 28 at 00:00 EDT, 04:00 UTC.
    expect(weekStart(at("2026-10-01T12:00:00Z")).toISOString()).toBe("2026-09-28T04:00:00.000Z");
    // Monday 00:00 EDT exactly is that week; one second earlier is Sunday, the week before.
    expect(weekStart(at("2026-09-28T04:00:00Z")).toISOString()).toBe("2026-09-28T04:00:00.000Z");
    expect(weekStart(at("2026-09-28T03:59:59Z")).toISOString()).toBe("2026-09-21T04:00:00.000Z");
    // DST ends Sunday Nov 1, 2026: Monday Nov 2 begins at 00:00 EST, 05:00 UTC.
    expect(weekStart(at("2026-11-04T12:00:00Z")).toISOString()).toBe("2026-11-02T05:00:00.000Z");
    expect(weekStart(at("2026-11-02T04:59:59Z")).toISOString()).toBe("2026-10-26T04:00:00.000Z");
    // An unknown state reads as Eastern.
    expect(weekStart(at("2026-09-28T03:59:59Z"), ownerTimeZone("Ontario")).toISOString()).toBe("2026-09-21T04:00:00.000Z");
  });

  it("a Central business's week starts Monday 00:00 Central, across the DST change", () => {
    const zone = ownerTimeZone("TX");
    expect(zone).toBe("America/Chicago");
    // Monday Sep 28 00:00 CDT is 05:00 UTC; one second earlier is still the week before.
    expect(weekStart(at("2026-09-28T05:00:00Z"), zone).toISOString()).toBe("2026-09-28T05:00:00.000Z");
    expect(weekStart(at("2026-09-28T04:59:59Z"), zone).toISOString()).toBe("2026-09-21T05:00:00.000Z");
    // 04:30 UTC Monday is already Monday in Eastern but still Sunday in Central.
    expect(weekStart(at("2026-09-28T04:30:00Z")).toISOString()).toBe("2026-09-28T04:00:00.000Z");
    expect(weekStart(at("2026-09-28T04:30:00Z"), zone).toISOString()).toBe("2026-09-21T05:00:00.000Z");
    // DST ends Sunday Nov 1: Monday Nov 2 begins at 00:00 CST, 06:00 UTC.
    expect(weekStart(at("2026-11-04T12:00:00Z"), zone).toISOString()).toBe("2026-11-02T06:00:00.000Z");
    expect(weekStart(at("2026-11-02T05:59:59Z"), zone).toISOString()).toBe("2026-10-26T05:00:00.000Z");
  });

  it("a Pacific business's week starts Monday 00:00 Pacific, across both DST changes", () => {
    const zone = ownerTimeZone("California");
    expect(zone).toBe("America/Los_Angeles");
    // Monday Sep 28 00:00 PDT is 07:00 UTC.
    expect(weekStart(at("2026-09-28T07:00:00Z"), zone).toISOString()).toBe("2026-09-28T07:00:00.000Z");
    expect(weekStart(at("2026-09-28T06:59:59Z"), zone).toISOString()).toBe("2026-09-21T07:00:00.000Z");
    // DST ends Sunday Nov 1: Monday Nov 2 begins at 00:00 PST, 08:00 UTC.
    expect(weekStart(at("2026-11-02T08:00:00Z"), zone).toISOString()).toBe("2026-11-02T08:00:00.000Z");
    expect(weekStart(at("2026-11-02T07:59:59Z"), zone).toISOString()).toBe("2026-10-26T07:00:00.000Z");
    // DST starts Sunday Mar 8, 2026: the week that began Monday Mar 2 at 00:00 PST
    // (08:00 UTC) runs to Monday Mar 9 at 00:00 PDT (07:00 UTC).
    expect(weekStart(at("2026-03-09T06:59:59Z"), zone).toISOString()).toBe("2026-03-02T08:00:00.000Z");
    expect(weekStart(at("2026-03-09T07:00:00Z"), zone).toISOString()).toBe("2026-03-09T07:00:00.000Z");
  });

  it("counts from publish, newest week first, zero weeks shown, marked rows left out, other tenants never counted", async () => {
    const store = inMemoryLeadStore();
    await store.insert("tenant-a", lead("2026-09-15T10:00:00Z")); // before publish: not counted
    await store.insert("tenant-a", lead("2026-09-16T10:00:00Z"));
    await store.insert("tenant-a", lead("2026-09-17T10:00:00Z"));
    await store.insert("tenant-a", lead("2026-10-01T10:00:00Z"));
    await store.insert("tenant-a", lead("2026-10-02T10:00:00Z"));
    await store.insert("tenant-b", lead("2026-10-01T10:00:00Z"));
    store.markNotRequest(store.rows().find((r) => r.receivedAt === "2026-10-02T10:00:00.000Z")!.id);

    const weeks = await ownerWeeklyCounts("tenant-a", { publishedAt: "2026-09-15T12:00:00Z", now: at("2026-10-03T00:00:00Z"), store });
    expect(weeks).toEqual([
      { weekStart: "2026-09-28", count: 1 },
      { weekStart: "2026-09-21", count: 0 },
      { weekStart: "2026-09-14", count: 2 },
    ]);
  });

  it("buckets by the business's own week: a Sunday night Pacific request counts in the week it was sent there", async () => {
    const store = inMemoryLeadStore();
    // Sunday Sep 27, 10:30 PM PDT: Monday in Eastern, still Sunday in Los Angeles.
    await store.insert("tenant-a", lead("2026-09-28T05:30:00Z"));
    // Monday Sep 28, 00:30 AM PDT: the new Pacific week.
    await store.insert("tenant-a", lead("2026-09-28T07:30:00Z"));
    const opts = { publishedAt: "2026-09-15T12:00:00Z", now: at("2026-10-03T00:00:00Z"), store };

    expect(await ownerWeeklyCounts("tenant-a", { ...opts, timeZone: ownerTimeZone("CA") })).toEqual([
      { weekStart: "2026-09-28", count: 1 },
      { weekStart: "2026-09-21", count: 1 },
      { weekStart: "2026-09-14", count: 0 },
    ]);
    // With no zone the fallback is Eastern, where both fall in the week of Sep 28.
    expect(await ownerWeeklyCounts("tenant-a", opts)).toEqual([
      { weekStart: "2026-09-28", count: 2 },
      { weekStart: "2026-09-21", count: 0 },
      { weekStart: "2026-09-14", count: 0 },
    ]);
  });

  it("labels a week by its Monday in the business's zone, not Eastern's", async () => {
    const store = inMemoryLeadStore();
    // Hawaii (UTC-10, no DST): Monday Sep 28 00:00 HST is 10:00 UTC.
    const weeks = await ownerWeeklyCounts("tenant-a", {
      publishedAt: "2026-09-28T10:00:00Z",
      now: at("2026-09-28T10:00:00Z"),
      store,
      timeZone: ownerTimeZone("HI"),
    });
    expect(weeks).toEqual([{ weekStart: "2026-09-28", count: 0 }]);
    // One second earlier it is still Sunday Sep 27 in Honolulu.
    const before = await ownerWeeklyCounts("tenant-a", {
      publishedAt: "2026-09-28T09:59:59Z",
      now: at("2026-09-28T09:59:59Z"),
      store,
      timeZone: ownerTimeZone("HI"),
    });
    expect(before).toEqual([{ weekStart: "2026-09-21", count: 0 }]);
  });

  it("caps the number of weeks shown, and shows nothing before publish or with no store", async () => {
    const store = inMemoryLeadStore();
    const weeks = await ownerWeeklyCounts("tenant-a", { publishedAt: "2026-01-01T00:00:00Z", now: at("2026-10-03T00:00:00Z"), store, weeks: 4 });
    expect(weeks).toHaveLength(4);
    expect(weeks?.every((w) => w.count === 0)).toBe(true);
    expect(await ownerWeeklyCounts("tenant-a", { publishedAt: null, now: at("2026-10-03T00:00:00Z"), store })).toEqual([]);
    expect(await ownerWeeklyCounts("tenant-a", { publishedAt: "2026-09-15T00:00:00Z", now: at("2026-10-03T00:00:00Z"), store: null })).toBeNull();
  });

  it("is shown to the owner only with the switch on and a published site", () => {
    const published = { ...emptySubscription("tenant-a"), state: "active" as const, publishedAt: "2026-09-15T00:00:00Z" };
    const on = { LEAD_FORM_ENABLED: "true", LEAD_FORM_SECRET: "k".repeat(40) };
    expect(ownerLeadCountVisible(published, on, true)).toBe(true);
    expect(ownerLeadCountVisible(published, {}, true)).toBe(false);
    expect(ownerLeadCountVisible({ ...published, publishedAt: null }, on, true)).toBe(false);
    // LL2-S1: the environment alone shows nothing.
    expect(ownerLeadCountVisible(published, on, false)).toBe(false);
  });
});

describe("ops lead counts", () => {
  it("counts only, never a requester's details", async () => {
    const store = inMemoryLeadStore();
    await store.insert("tenant-a", { ...lead("2026-10-01T10:00:00Z"), name: "Ana Ruiz", phone: "6165550142" });
    const counts = await opsLeadCounts(store, at("2026-10-02T00:00:00Z"));
    expect(counts).toEqual({ stored: 1, unnotified: 1, pastPurge: 0 });
    expect(JSON.stringify(counts)).not.toContain("Ana");
    expect(await opsLeadCounts(null, at("2026-10-02T00:00:00Z"))).toBeNull();
  });
});
