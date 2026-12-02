import { describe, expect, it, vi } from "vitest";

/**
 * Issue #69: the production deps with `GBP_ENABLED` false (in code). The run
 * answers off before the real tenant lister is called or a Google adapter is
 * built. Both are mocked here only to count calls.
 */

const calls = vi.hoisted(() => ({ tenants: 0, adapters: 0 }));
vi.mock("./tenants", async (orig) => ({
  ...(await orig<typeof import("./tenants")>()),
  listDraftTenants: async () => { calls.tenants += 1; return []; },
}));
vi.mock("@/app/_lib/gbp/wiring", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/gbp/wiring")>()),
  liveManagerAdapters: () => { calls.adapters += 1; throw new Error("no Google in tests"); },
}));

import { defaultReviewDraftBatchDeps, runReviewDraftBatch } from "./batch";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";

describe("review draft batch, production deps", () => {
  it("GBP_ENABLED false: answers off, the tenant lister is not called and no Google adapter is built", async () => {
    expect(GBP_ENABLED).toBe(false);
    expect(await runReviewDraftBatch(defaultReviewDraftBatchDeps())).toEqual({ status: "off" });
    expect(calls).toEqual({ tenants: 0, adapters: 0 });
  });

  it("the production deps pass no enabled, draftsEnabled, poster or sender", () => {
    const d = defaultReviewDraftBatchDeps() as unknown as Record<string, unknown>;
    expect(Object.keys(d).sort()).toEqual(["gbp", "replies", "store", "tenants"]);
  });
});
