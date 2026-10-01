import { describe, expect, it } from "vitest";
import { emptySubscription } from "@/app/_lib/billing/store";
import { inMemoryLeadStore, type LeadInsert } from "./store";
import { opsLeadCounts, ownerLeadCountVisible, ownerWeeklyCounts, weekStartUtc } from "./counts";

/**
 * The honest count (ADR-0028 decision 8; compliance ll1, Part 1, the count's
 * definition): stored requests since publish, minus those the owner marked as
 * not a request, by week, weeks with zero shown. /ops sees counts only.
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
  it("weeks start Monday 00:00 UTC", () => {
    expect(weekStartUtc(at("2026-10-01T12:00:00Z")).toISOString()).toBe("2026-09-28T00:00:00.000Z");
    expect(weekStartUtc(at("2026-09-28T00:00:00Z")).toISOString()).toBe("2026-09-28T00:00:00.000Z");
    expect(weekStartUtc(at("2026-10-04T23:59:59Z")).toISOString()).toBe("2026-09-28T00:00:00.000Z");
  });

  it("counts from publish, newest week first, zero weeks shown, marked rows left out, other tenants never counted", async () => {
    const store = inMemoryLeadStore();
    await store.insert("tenant-a", lead("2026-09-14T10:00:00Z")); // before publish: not counted
    await store.insert("tenant-a", lead("2026-09-16T10:00:00Z"));
    await store.insert("tenant-a", lead("2026-09-17T10:00:00Z"));
    await store.insert("tenant-a", lead("2026-10-01T10:00:00Z"));
    await store.insert("tenant-a", lead("2026-10-02T10:00:00Z"));
    await store.insert("tenant-b", lead("2026-10-01T10:00:00Z"));
    store.markNotRequest(store.rows().find((r) => r.receivedAt === "2026-10-02T10:00:00.000Z")!.id);

    const weeks = await ownerWeeklyCounts("tenant-a", { publishedAt: "2026-09-15T00:00:00Z", now: at("2026-10-03T00:00:00Z"), store });
    expect(weeks).toEqual([
      { weekStart: "2026-09-28", count: 1 },
      { weekStart: "2026-09-21", count: 0 },
      { weekStart: "2026-09-14", count: 2 },
    ]);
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
    expect(ownerLeadCountVisible(published, on)).toBe(true);
    expect(ownerLeadCountVisible(published, {})).toBe(false);
    expect(ownerLeadCountVisible({ ...published, publishedAt: null }, on)).toBe(false);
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
