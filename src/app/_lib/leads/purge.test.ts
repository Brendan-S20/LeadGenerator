import { describe, expect, it } from "vitest";
import { inMemoryLeadStore, type LeadInsert, type LeadStore } from "./store";
import { LEAD_RETENTION_AFTER_END_DAYS, LEAD_RETENTION_DAYS, runLeadPurge } from "./purge";

/**
 * ADR-0028 decision 5: a request is deleted 180 days after receipt or 30 days
 * after the subscription ends, whichever is first, by a daily cron. A failed
 * run, or a row left past purge_after, reaches the operator (E5's pattern).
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

describe("runLeadPurge", () => {
  it("the windows are 180 days and 30 days after the end", () => {
    expect(LEAD_RETENTION_DAYS).toBe(180);
    expect(LEAD_RETENTION_AFTER_END_DAYS).toBe(30);
  });

  it("deletes rows past 180 days, and an ended tenant's rows 30 days after it ended", async () => {
    const store = inMemoryLeadStore();
    await store.insert("old-tenant", lead("2026-01-01T00:00:00Z"));
    await store.insert("ended-tenant", lead("2026-09-01T00:00:00Z"));
    await store.insert("ended-recent", lead("2026-09-01T00:00:00Z"));
    await store.insert("live-tenant", lead("2026-09-01T00:00:00Z"));
    const alerts: unknown[] = [];
    const out = await runLeadPurge({
      store,
      now: () => at("2026-10-01T00:00:00Z"),
      ended: async () => [
        { slug: "ended-tenant", endedAt: at("2026-08-15T00:00:00Z") },
        { slug: "ended-recent", endedAt: at("2026-09-20T00:00:00Z") },
      ],
      alert: async (c) => { alerts.push(c); return true; },
    });
    expect(out).toEqual({ status: "purged", deleted: 2, shortened: 2, pastPurge: 0 });
    expect(store.rows().map((r) => r.slug).sort()).toEqual(["ended-recent", "live-tenant"]);
    expect(store.rows().find((r) => r.slug === "ended-recent")?.purgeAfter).toBe("2026-10-20T00:00:00.000Z");
    expect(alerts).toEqual([]);
  });

  it("no store means nothing can have been stored: a clean no-op", async () => {
    expect(await runLeadPurge({ store: null, now: () => at("2026-10-01T00:00:00Z"), ended: async () => [] })).toEqual({ status: "no_store" });
  });

  it("a failed run alerts with counts only and reports failure", async () => {
    const store = inMemoryLeadStore();
    const broken: LeadStore = { ...store, deleteExpired: async () => { throw new Error("db down at row 7 for ana@example.com"); } };
    const alerts: unknown[] = [];
    const out = await runLeadPurge({ store: broken, now: () => at("2026-10-01T00:00:00Z"), ended: async () => [], alert: async (c) => { alerts.push(c); return true; } });
    expect(out).toEqual({ status: "failed", error: "Error", alerted: true });
    expect(JSON.stringify(alerts)).not.toContain("ana@example.com");
  });

  it("a row still past purge_after after the run alerts too", async () => {
    const store = inMemoryLeadStore();
    await store.insert("t", lead("2026-01-01T00:00:00Z"));
    const stuck: LeadStore = { ...store, deleteExpired: async () => 0 };
    const out = await runLeadPurge({ store: stuck, now: () => at("2026-10-01T00:00:00Z"), ended: async () => [], alert: null });
    expect(out).toEqual({ status: "rows_past_purge", deleted: 0, shortened: 0, pastPurge: 1, alerted: false });
  });
});
