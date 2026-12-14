import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { planChangeRecorder } from "./plan-record";
import { emptySubscription, loadSubscription, overwriteSubscription, type StoreRoot } from "./store";
import { handleBillingEvent } from "./webhook";

let dir: string;
let root: StoreRoot;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "plan-record-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
  await overwriteSubscription({ ...emptySubscription("acme"), state: "claimed", ownerEmail: "o@x.com" }, root);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const base = { tenantSlug: "acme", sessionId: "cs_test_1", test: true } as const;
const checkout: BillingEvent = { ...base, type: "checkout.completed", tier: "growth", occurredAt: new Date("2026-10-01T00:00:00Z") };
const moved: BillingEvent = { ...base, type: "subscription.updated", tier: "command", occurredAt: new Date("2026-10-11T00:00:00Z") };

describe("the plan record (issue #62)", () => {
  it("is off by default", () => {
    expect(planChangeRecorder()).toBeNull();
  });

  it("records the first checkout and each change once, a late older one included", async () => {
    const recordPlanChange = vi.fn(async () => {});
    const late: BillingEvent = { ...moved, tier: "foundation", occurredAt: new Date("2026-10-05T00:00:00Z") };
    for (const event of [checkout, moved, late, moved]) await handleBillingEvent(event, root, { recordPlanChange });
    expect(recordPlanChange.mock.calls).toEqual([
      ["acme", { tier: "growth", at: checkout.occurredAt }],
      ["acme", { tier: "command", at: moved.occurredAt }],
      ["acme", { tier: "foundation", at: late.occurredAt }],
    ]);
  });

  it("records nothing for an update when no plan is running", async () => {
    const recordPlanChange = vi.fn(async () => {});
    await handleBillingEvent(moved, root, { recordPlanChange });
    expect(recordPlanChange).not.toHaveBeenCalled();
  });

  it("saves nothing when the write fails, so the redelivery records it", async () => {
    await expect(handleBillingEvent(checkout, root, { recordPlanChange: () => Promise.reject(new Error("down")) })).rejects.toThrow("down");
    expect((await loadSubscription("acme", root)).state).toBe("claimed");
  });
});
