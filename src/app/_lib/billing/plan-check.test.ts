import { describe, expect, it } from "vitest";
import { checkPlanHistory, PLAN_CHECK_GRACE_MS, PLAN_CHECK_LIVE, planCheckFindings, type CheckedSubscription } from "./plan-check";
import { owedPlanKeys } from "./plan-marks";

const NOW = new Date("2026-12-15T12:00:00Z");
const OLD = new Date(NOW.getTime() - PLAN_CHECK_GRACE_MS - 1000).toISOString();
const YOUNG = new Date(NOW.getTime() - PLAN_CHECK_GRACE_MS + 60_000).toISOString();
const sub = (over: Partial<CheckedSubscription> = {}): CheckedSubscription => ({ slug: "acme", state: "active", tier: "growth", processedEventKeys: [], updatedAt: OLD, ...over });
const ROW = { at: "2026-12-01T00:00:00Z", tier: "growth" as const };

async function run(subs: CheckedSubscription[], rows: Record<string, { at: string; tier: "foundation" | "growth" | "command" }[]> = { acme: [ROW] }) {
  return checkPlanHistory({ now: NOW, subscriptions: async () => subs, planChanges: async (slug) => rows[slug] ?? [] });
}

describe("plan check", () => {
  it("is off in code", () => {
    expect(PLAN_CHECK_LIVE).toBe(false);
  });

  it("is clean when the newest row matches and nothing is owed", async () => {
    const r = await run([sub({ processedEventKeys: ["plan_pending:k", "plan_done:k"] })]);
    expect(planCheckFindings(r)).toBe(0);
    expect(r.checked).toBe(1);
  });

  it("reports an owed mark past the grace period, not inside it", async () => {
    expect((await run([sub({ processedEventKeys: ["plan_pending:stripe_event:evt_1"] })])).owed).toEqual(["acme"]);
    expect((await run([sub({ processedEventKeys: ["plan_pending:stripe_event:evt_1"], updatedAt: YOUNG })])).owed).toEqual([]);
  });

  it("does not report an owed mark that was then done", () => {
    expect(owedPlanKeys(["plan_pending:a", "plan_pending:b", "plan_done:a"])).toEqual(["b"]);
  });

  it("reports a newest row that names another tier, using the newest by time", async () => {
    const rows = { acme: [{ at: "2026-12-02T00:00:00Z", tier: "command" as const }, { at: "2026-12-01T00:00:00Z", tier: "growth" as const }] };
    expect((await run([sub()], rows)).mismatched).toEqual(["acme"]);
    expect((await run([sub({ tier: "command" })], rows)).mismatched).toEqual([]);
  });

  it("catches a lost owed mark through the tier mismatch", async () => {
    const r = await run([sub({ tier: "command", processedEventKeys: [] })]);
    expect(r.mismatched).toEqual(["acme"]);
  });

  it("reports a running subscription with no row, past due included", async () => {
    expect((await run([sub()], { acme: [] })).noRow).toEqual(["acme"]);
    expect((await run([sub({ state: "past_due" })], { acme: [] })).noRow).toEqual(["acme"]);
  });

  it("ignores canceled and unpaid subscriptions", async () => {
    for (const state of ["canceled", "claimed", "none"]) {
      expect(planCheckFindings(await run([sub({ state })], { acme: [] }))).toBe(0);
    }
  });

  it("holds findings inside the grace period", async () => {
    expect(planCheckFindings(await run([sub({ updatedAt: YOUNG })], { acme: [] }))).toBe(0);
  });

  it("fails when the history cannot be read, even inside the grace period", async () => {
    const r = await checkPlanHistory({
      now: NOW,
      subscriptions: async () => [sub({ updatedAt: YOUNG })],
      planChanges: async () => {
        throw new Error('relation "subscription_plan_changes" does not exist');
      },
    });
    expect(r.unreadable).toEqual(["acme"]);
  });

  it("throws when the subscriptions cannot be listed", async () => {
    await expect(checkPlanHistory({ now: NOW, subscriptions: async () => Promise.reject(new Error("down")), planChanges: async () => [] })).rejects.toThrow();
  });

  it("treats an unreadable time as unreadable", async () => {
    expect((await run([sub({ updatedAt: "garbage" })])).unreadable).toEqual(["acme"]);
    expect((await run([sub()], { acme: [{ at: "garbage", tier: "growth" }] })).unreadable).toEqual(["acme"]);
  });
});
