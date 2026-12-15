import { beforeEach, describe, expect, it, vi } from "vitest";

/** Issue #62: the ops loader hands the plan check only the fields it reads, and never hides a failed read. */

const list = vi.hoisted(() => vi.fn());
vi.mock("@/app/_lib/data-backend", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/data-backend")>()),
  storeDb: () => ({ subscriptions: { listForOps: list } }),
}));

import { loadPlanCheckSubscriptions } from "./plan-check-subscriptions";

const CHECKED = { slug: "acme", state: "active", tier: "growth", processedEventKeys: ["plan_pending:k"], updatedAt: "2026-12-01T00:00:00Z" };

describe("loadPlanCheckSubscriptions", () => {
  beforeEach(() => {
    list.mockReset();
  });

  it("returns every subscription with only the checked fields", async () => {
    list.mockResolvedValue([{ ...CHECKED, stripeCustomerId: "cus_x" }, { ...CHECKED, slug: "beta", state: "canceled" }]);
    expect(await loadPlanCheckSubscriptions()).toEqual([CHECKED, { ...CHECKED, slug: "beta", state: "canceled" }]);
  });

  it("throws when the list cannot be read", async () => {
    list.mockRejectedValue(new Error("down"));
    await expect(loadPlanCheckSubscriptions()).rejects.toThrow("down");
  });
});
