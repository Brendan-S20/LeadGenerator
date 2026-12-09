import { describe, expect, it, vi } from "vitest";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { pageCapsForTier } from "@/lib/billing/tier-caps";

let load: (slug: string) => Promise<SubscriptionRecord> = async (slug) => emptySubscription(slug);
vi.mock("@/app/_lib/billing/store", async (original) => ({
  ...(await original<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: (slug: string) => load(slug),
}));

const { planTierFor } = await import("./plan-tier");

const SLUG = "alpha-roofing";
const paid = (tier: "foundation" | "growth" | "command", state: SubscriptionRecord["state"] = "active"): SubscriptionRecord => ({ ...emptySubscription(SLUG), state, tier });

describe("planTierFor: the plan a build is made for", () => {
  it("a paying Command account builds at Command", async () => {
    load = async () => paid("command");
    expect(await planTierFor(SLUG)).toBe("command");
    load = async () => paid("command", "past_due");
    expect(await planTierFor(SLUG)).toBe("command");
  });

  it("no paid plan builds at the default caps, granting nothing unpaid", async () => {
    load = async () => emptySubscription(SLUG);
    expect(await planTierFor(SLUG)).toBeUndefined();
    load = async () => paid("command", "canceled");
    expect(await planTierFor(SLUG)).toBeUndefined();
  });

  it("a failed lookup is an error, not a silent downgrade of a paying Command account to Foundation", async () => {
    load = () => Promise.reject(new Error("subscriptions read timed out"));
    await expect(planTierFor(SLUG)).rejects.toThrow("subscriptions read timed out");
    // What the bug did: answer undefined, which the build reads as Foundation's caps.
    expect(pageCapsForTier(undefined)).toEqual(pageCapsForTier("foundation"));
  });
});
