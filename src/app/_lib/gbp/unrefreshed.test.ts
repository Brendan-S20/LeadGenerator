import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptySubscription, overwriteSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { connected, NOW, OWNER, SLUG } from "@/app/_lib/review-replies/testing";
import { sweepReplyContent } from "@/app/_lib/review-replies/withdraw";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import type { BillingEvent, TierId } from "@/lib/providers/billing";
import { runGrowthReviewSync } from "./review-refresh";
import type { GbpStore } from "./store";

/**
 * The privacy page: stored reviews are refreshed once a day while connected.
 * A plan that gets no daily refresh keeps none.
 */

type Sub = { state: SubscriptionState; tier: TierId | null };

const SNAPSHOT = { newReviewUri: "https://g.page/r/x/review", mapsUri: "https://maps.google.com/?cid=1", averageRating: 4.5, totalReviewCount: 4 };
const NO_SNAPSHOT = { snapshotFetchedAt: null, newReviewUri: null, mapsUri: null, averageRating: null, totalReviewCount: null };

/** Connected, with `site_reviews`, three cached reviews and a snapshot; `replying` adds the reply grant and a draft. */
async function tenant(replying: boolean) {
  const e = await connected({ grantReviews: replying });
  await e.gbpStore.markSynced(e.connection.id, NOW, SNAPSHOT);
  const left = async () => (await e.gbpStore.reviews(e.connection.id)).length;
  const row = async () => (await e.gbpStore.connections(SLUG))[0]!;
  return { ...e, left, row };
}

const sweep = (e: Awaited<ReturnType<typeof tenant>>, subscription: (slug: string) => Promise<Sub>, gbpStore: GbpStore = e.gbpStore, packOf: (slug: string) => Promise<string | null> = async () => "trades_replacement") =>
  sweepReplyContent({
    gbpStore,
    replies: e.replies,
    subscription,
    planAllows: async (slug) => {
      const s = await subscription(slug);
      return s.tier === "command" && (s.state === "active" || s.state === "past_due");
    },
    packOf,
    alert: vi.fn(),
    now: () => NOW,
  });

const on = (state: SubscriptionState, tier: TierId) => async () => ({ state, tier });

describe("the nightly sweep and a plan with no daily refresh", () => {
  it.each([
    ["Growth moved to Foundation", false, "active", "foundation"],
    ["Command moved to Foundation", true, "active", "foundation"],
    ["Growth no longer active, with no cancel event", false, "canceled", "growth"],
    ["Command no longer active, with no cancel event", true, "claimed", "command"],
  ] as const)("%s: deletes reviews and snapshot, keeps the connection and site_reviews", async (_why, replying, state, tier) => {
    const e = await tenant(replying);
    expect(await sweep(e, on(state, tier))).toEqual({ removed: 3, failed: 0 });
    expect(await e.left()).toBe(0);
    expect(await e.row()).toMatchObject({ ...NO_SNAPSHOT, revokedAt: null });
    expect(await e.gbpStore.activeGrant(SLUG, "site_reviews")).not.toBeNull();
  });

  it.each([
    ["growth", "past_due"],
    ["command", "past_due"],
    ["growth", "active"],
    ["command", "active"],
  ] as const)("keeps everything for %s %s", async (tier, state) => {
    const e = await tenant(false);
    expect(await sweep(e, on(state, tier))).toEqual({ removed: 0, failed: 0 });
    expect(await e.left()).toBe(3);
    expect((await e.row()).snapshotFetchedAt).toEqual(NOW);
  });

  it.each([false, true])("a failed plan read deletes nothing and counts as a failure (replying: %s)", async (replying) => {
    const e = await tenant(replying);
    const boom = async (): Promise<never> => {
      throw new Error("db down");
    };
    expect(await sweep(e, boom)).toEqual({ removed: 0, failed: 1 });
    expect(await e.left()).toBe(3);
    expect((await e.row()).snapshotFetchedAt).toEqual(NOW);
  });

  it("a delete that keeps failing counts as a failure", async () => {
    const e = await tenant(false);
    vi.spyOn(e.gbpStore, "deleteReviews").mockRejectedValue(new Error("db down"));
    expect(await sweep(e, on("active", "foundation"))).toEqual({ removed: 0, failed: 1 });
  });

  it("moving back up refills at the next sync", async () => {
    const e = await tenant(false);
    await sweep(e, on("active", "foundation"));
    expect(await e.left()).toBe(0);
    const out = await runGrowthReviewSync({ enabled: true, store: () => e.gbpStore, subscription: on("active", "growth"), packOf: async () => "trades_replacement", gbp: () => e.gbp, now: () => NOW });
    expect(out).toMatchObject({ synced: 1 });
    expect(await e.left()).toBeGreaterThan(0);
    expect((await e.row()).snapshotFetchedAt).toEqual(NOW);
  });

  it("leaves another tenant's reviews alone", async () => {
    const e = await tenant(false);
    const other = "other-roofing";
    const invite = await e.gbpStore.saveInvite({ tenantSlug: other, invitedBy: OWNER, invitedAt: NOW });
    const c = await e.gbpStore.saveConnection({ tenantSlug: other, ref: { accountId: e.connection.ref.accountId, locationId: "2222222222" }, inviteId: invite.id, grantedAt: NOW });
    await e.gbpStore.grant({ tenantSlug: other, class: "site_reviews", grantedBy: OWNER, grantedAt: NOW, method: "portal_toggle", evidence: "test" });
    const mine = (await e.gbpStore.reviews(e.connection.id))[0]!;
    await e.gbpStore.replaceReviews(c.id, [{ ...mine, id: "theirs", connectionId: c.id }]);
    await sweep(e, async (slug) => ({ state: "active", tier: slug === SLUG ? "foundation" : "growth" }));
    expect(await e.left()).toBe(0);
    expect((await e.gbpStore.reviews(c.id)).map((r) => r.id)).toEqual(["theirs"]);
  });
});

describe("the nightly sweep and the business type, on a plan with a daily refresh", () => {
  const run = (e: Awaited<ReturnType<typeof tenant>>, packOf: (slug: string) => Promise<string | null>) => sweep(e, on("active", "command"), e.gbpStore, packOf);

  it.each([false, true])("a health practice keeps no reviews or snapshot, site_reviews on (replying: %s)", async (replying) => {
    const e = await tenant(replying);
    expect(await run(e, async () => "medical_dental")).toEqual({ removed: 3, failed: 0 });
    expect(await e.left()).toBe(0);
    expect(await e.row()).toMatchObject({ ...NO_SNAPSHOT, revokedAt: null });
    expect(await e.gbpStore.activeGrant(SLUG, "site_reviews")).not.toBeNull();
  });

  it.each([false, true])("a failed type read deletes nothing and counts as a failure (replying: %s)", async (replying) => {
    const e = await tenant(replying);
    const boom = async (): Promise<never> => {
      throw new Error("db down");
    };
    expect(await run(e, boom)).toEqual({ removed: 0, failed: 1 });
    expect(await e.left()).toBe(3);
    expect((await e.row()).snapshotFetchedAt).toEqual(NOW);
  });

  it.each([false, true])("no type set is not a health practice (replying: %s)", async (replying) => {
    const e = await tenant(replying);
    expect(await run(e, async () => null)).toEqual({ removed: 0, failed: 0 });
    expect(await e.left()).toBe(3);
    expect((await e.row()).snapshotFetchedAt).toEqual(NOW);
  });

  it("leaves another tenant's reviews alone", async () => {
    const e = await tenant(false);
    const other = "other-roofing";
    const invite = await e.gbpStore.saveInvite({ tenantSlug: other, invitedBy: OWNER, invitedAt: NOW });
    const c = await e.gbpStore.saveConnection({ tenantSlug: other, ref: { accountId: e.connection.ref.accountId, locationId: "2222222222" }, inviteId: invite.id, grantedAt: NOW });
    await e.gbpStore.grant({ tenantSlug: other, class: "site_reviews", grantedBy: OWNER, grantedAt: NOW, method: "portal_toggle", evidence: "test" });
    const mine = (await e.gbpStore.reviews(e.connection.id))[0]!;
    await e.gbpStore.replaceReviews(c.id, [{ ...mine, id: "theirs", connectionId: c.id }]);
    await run(e, async (slug) => (slug === SLUG ? "medical_dental" : "trades_replacement"));
    expect(await e.left()).toBe(0);
    expect((await e.gbpStore.reviews(c.id)).map((r) => r.id)).toEqual(["theirs"]);
  });
});

describe("at the plan change itself", () => {
  let dir: string;
  let root: StoreRoot;
  useStoreBackend();
  beforeEach(async () => {
    await ensureTenant(SLUG);
    dir = mkdtempSync(join(tmpdir(), "northlight-unrefreshed-"));
    root = { subscriptionsRoot: join(dir, "subscriptions") };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    ["growth", "foundation", 1],
    ["command", "foundation", 1],
    ["command", "growth", 0],
    ["foundation", "growth", 0],
  ] as const)("%s to %s drops stored content %i time(s)", async (from, to, times) => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", tier: from, activeSessionId: "cs_test_1", live: false }, root);
    const dropUnrefreshed = vi.fn(async () => null);
    const event = { type: "subscription.updated", sessionId: "cs_test_1", tenantSlug: SLUG, tier: to, occurredAt: new Date("2026-10-27T12:00:00.000Z"), test: true } as BillingEvent;
    await handleBillingEvent(event, root, { dropUnrefreshed, withdrawReplies: async () => null });
    expect(dropUnrefreshed).toHaveBeenCalledTimes(times);
  });
});
