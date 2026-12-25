import { describe, expect, it, vi } from "vitest";
import { memoryOutboxStore } from "@/app/_lib/owner-notices/outbox";
import { appDrainDeps } from "@/app/_lib/owner-notices/wiring";
import { draftNewReplies } from "./drafts";
import { ACCOUNT_URL, connected, NOW, SLUG } from "./testing";
import { countWaitingDrafts } from "./waiting";

// The store is null outside postgres mode, where the drain has nothing to count from.
vi.mock("@/app/_lib/gbp/wiring", async (real) => {
  const { memoryGbpStore } = await import("@/app/_lib/gbp/store");
  return { ...(await real<object>()), appGbpStore: () => memoryGbpStore() };
});

/** Issue #69: the digest's number is counted when it is sent. */

async function drafted() {
  const e = await connected();
  await draftNewReplies(
    { connection: e.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: e.gbpStore, replies: e.replies, now: () => NOW },
  );
  const deps = { gbpStore: e.gbpStore, replies: e.replies, planAllows: async () => true, packOf: async (): Promise<string | null> => "trades_replacement" };
  return { ...e, deps };
}

describe("countWaitingDrafts", () => {
  it("counts the drafts on unanswered reviews, and none once their reviews are gone", async () => {
    const e = await drafted();
    const all = (await e.replies.list(SLUG)).length;
    expect(all).toBeGreaterThan(0);
    expect(await countWaitingDrafts(SLUG, e.deps)).toBe(all);
    await e.gbpStore.replaceReviews(e.connection.id, []);
    expect(await countWaitingDrafts(SLUG, e.deps)).toBe(0);
  });

  it("says the type is missing rather than zero, so a held digest is kept; zero once nothing waits", async () => {
    const e = await drafted();
    const untyped = { ...e.deps, packOf: async () => null };
    expect(await countWaitingDrafts(SLUG, untyped)).toBe("no_type");
    await e.gbpStore.replaceReviews(e.connection.id, []);
    expect(await countWaitingDrafts(SLUG, untyped)).toBe(0);
  });

  it("is zero when the owner can no longer approve: plan, business type or consent", async () => {
    const e = await drafted();
    expect(await countWaitingDrafts(SLUG, { ...e.deps, planAllows: async () => false })).toBe(0);
    expect(await countWaitingDrafts(SLUG, { ...e.deps, packOf: async () => "medical_dental" })).toBe(0);
    await e.gbpStore.revokeGrants(SLUG, ["reviews"], NOW);
    expect(await countWaitingDrafts(SLUG, e.deps)).toBe(0);
  });
});

describe("the drain's wiring", () => {
  it("gives the drain a count to read, so a digest is not held for want of one", async () => {
    const { waitingDrafts } = appDrainDeps(memoryOutboxStore());
    expect(await waitingDrafts!("nobody-here")).toBe(0);
  });
});
