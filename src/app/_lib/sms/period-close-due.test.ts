import { describe, expect, it } from "vitest";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { memorySms } from "@/lib/providers/db/sms";
import { LINE_ITEMS } from "./billing-names";
import { runPeriodCloses, type PeriodCloseRunDeps } from "./period-close-due";

const NOW = new Date("2026-12-14T12:00:00Z");

const SUB: SubscriptionRecord = {
  ...emptySubscription("acme"),
  state: "active",
  tier: "growth",
  startedAt: "2026-10-01T00:00:00Z",
  billingAnchorDay: 1,
  activeSessionId: "cs_test_1",
  live: false,
};

/** Two ledger rows: one from a closed period, one from the open one. No plan history, so the close itself records nothing. */
async function world(sub: Partial<SubscriptionRecord> = {}, over: Partial<PeriodCloseRunDeps> = {}) {
  const sms = memorySms();
  for (const periodKey of ["2026-11-01", "2026-12-01"]) {
    await sms.recordLedger("acme", { kind: "registration_one_time", periodKey, lineItem: LINE_ITEMS.registration, units: 1, unitCents: 450, billable: true, at: NOW });
  }
  const sent: { session: string; periods: number }[] = [];
  const deps: PeriodCloseRunDeps = {
    sms,
    calls: { calls: async () => [], allNumbers: async () => [] },
    live: true,
    planChanges: async () => [{ at: "2026-10-01T00:00:00Z", tier: "growth" }],
    extraLocations: async () => [],
    subscription: async () => ({ ...SUB, ...sub }),
    invoicer: {
      addLines: async (session, lines) => {
        sent.push({ session, periods: lines.length });
        return lines.length;
      },
    },
    now: () => NOW,
    ...over,
  };
  return { deps, sent };
}

describe("runPeriodCloses", () => {
  it("bills closed periods only", async () => {
    const w = await world();
    await expect(runPeriodCloses(["acme"], w.deps)).resolves.toEqual({ added: 1, held: [], failed: [] });
    expect(w.sent).toEqual([{ session: "cs_test_1", periods: 1 }]);
  });

  it("does nothing with texting off, and calls no invoicer with billing off", async () => {
    const off = await world({}, { live: false });
    await expect(runPeriodCloses(["acme"], off.deps)).resolves.toEqual({ added: 0, held: [], failed: [] });
    const unbilled = await world({}, { invoicer: null });
    await runPeriodCloses(["acme"], unbilled.deps);
    expect([...off.sent, ...unbilled.sent]).toEqual([]);
  });

  it.each([
    ["canceled", { state: "canceled" as const, canceledAt: "2026-12-05T00:00:00Z" }],
    ["live", { live: true }],
  ])("holds a %s subscription instead of billing it", async (_name, sub) => {
    const w = await world(sub);
    await expect(runPeriodCloses(["acme"], w.deps)).resolves.toMatchObject({ added: 0, held: ["acme"] });
    expect(w.sent).toEqual([]);
  });

  it("holds a tenant with no plan history and reports a throw as failed", async () => {
    const none = await world({}, { planChanges: async () => [], invoicer: null });
    await expect(runPeriodCloses(["acme"], none.deps)).resolves.toMatchObject({ held: ["acme"] });
    const broken = await world({}, { subscription: async () => Promise.reject(new Error("down")) });
    await expect(runPeriodCloses(["acme"], broken.deps)).resolves.toMatchObject({ failed: ["acme"] });
  });
});
