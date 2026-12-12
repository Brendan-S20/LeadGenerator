import { describe, expect, it } from "vitest";
import { accountPlanTargets, planChangeTargets } from "./plan-change";

/**
 * ADR-0067, Sentry on 70bb8eca: the account page's backup check. With the
 * embedded gate open no old plan targets are passed, whatever the record says;
 * closed, an active plan gets exactly `planChangeTargets`.
 */
// Issue #625: a Growth plan, since only Foundation is for sale and a Foundation plan has nowhere to move.
const active = { state: "active", tier: "growth", activeSessionId: "cs_test_1" } as const;

describe("accountPlanTargets", () => {
  it("gate closed, active plan: the same targets as before, and there are some", () => {
    const before = planChangeTargets(active);
    expect(before.length).toBeGreaterThan(0);
    expect(accountPlanTargets(active, true, false)).toEqual(before);
  });
  it("gate open: no old plan targets for an active plan", () => {
    expect(accountPlanTargets(active, true, true)).toEqual([]);
  });
  it("not shown as active: none, gate open or closed", () => {
    expect(accountPlanTargets(active, false, false)).toEqual([]);
    expect(accountPlanTargets(active, false, true)).toEqual([]);
  });
});
