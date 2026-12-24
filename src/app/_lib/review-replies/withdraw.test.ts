import { describe, expect, it, vi } from "vitest";
import { runGbpPurge } from "@/app/api/cron/gbp-purge/handler";
import { syncReviews } from "@/app/_lib/gbp/sync";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { turnOffReplies } from "./owner";
import { claimOf, releasedOf, type ReviewReplyRow } from "./store";
import { connected, NOW, OWNER, REPLIES_GRANTED_AT, SLUG } from "./testing";
import { sweepReplyContent, withdrawReplyContent, WITHDRAW_TRIES } from "./withdraw";

const DAY = 86_400_000;

/** A tenant with the reply grant only, and a draft for the first cached review. */
async function replyOnly() {
  const e = await connected();
  // The test connection also holds `site_reviews`; this customer never gave it.
  await e.gbpStore.revokeGrants(SLUG, ["site_reviews"], NOW);
  const cached = await e.gbpStore.reviews(e.connection.id);
  const id = cached[0]!.id;
  const row: ReviewReplyRow = {
    reviewId: id, tenantSlug: SLUG, connectionId: e.connection.id, status: "drafted", text: "Thank you for the kind words.",
    source: "template", ownerEdited: false, approvedBy: null, approvedAt: null, approvedTextHash: null,
    publishedAt: null, actionLogId: null, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
  await e.replies.insertIfAbsent(row);
  const left = async () => (await e.gbpStore.reviews(e.connection.id)).map((r) => r.id);
  return { ...e, cached, id, row, left };
}

const siteGrant = (store: GbpStore) => store.grant({ tenantSlug: SLUG, class: "site_reviews", grantedBy: OWNER, grantedAt: NOW, method: "portal_toggle", evidence: "test" });

describe("what a drafting read stores", () => {
  const before = new Date(REPLIES_GRANTED_AT.getTime() - DAY);
  const at = REPLIES_GRANTED_AT;
  const after = new Date(REPLIES_GRANTED_AT.getTime() + DAY);

  async function read(answered: readonly string[], site = false) {
    const e = await connected();
    const base = (await e.gbpStore.reviews(e.connection.id))[0]!;
    const page = [["old", before], ["at-grant", at], ["answered", before], ["new", after]].map(([id, createdAt]) => ({ ...base, id: id as string, createdAt: createdAt as Date }));
    e.gbp.setReviews(e.connection.ref, { reviews: page });
    await e.gbpStore.revokeGrants(SLUG, ["site_reviews"], NOW);
    if (site) await siteGrant(e.gbpStore);
    const out = await syncReviews(e.connection, { enabled: true, store: e.gbpStore, gbp: e.gbp, now: () => NOW }, { forDrafting: { answeredIds: async () => answered } });
    return { out, ids: (await e.gbpStore.reviews(e.connection.id)).map((r) => r.id).sort() };
  }

  it("only reviews posted after the grant, and those with a reply row, on the reply grant alone", async () => {
    expect(await read(["answered"])).toEqual({ out: { status: "synced", count: 2 }, ids: ["answered", "new"] });
  });

  it("the whole page with a live site_reviews grant", async () => {
    expect((await read([], true)).ids).toEqual(["answered", "at-grant", "new", "old"]);
  });
});

describe("turning replies off", () => {
  const off = (e: Awaited<ReturnType<typeof replyOnly>>, alert = vi.fn()) => turnOffReplies(SLUG, { enabled: true, gbpStore: e.gbpStore, replies: e.replies, now: () => NOW, alert });

  it("deletes the cached reviews and the drafts at once", async () => {
    const e = await replyOnly();
    expect(await off(e)).toBe("consent_off");
    expect(await e.left()).toEqual([]);
    expect(await e.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
  });

  it("revokes before it deletes", async () => {
    const e = await replyOnly();
    const real = e.gbpStore.deleteReviews.bind(e.gbpStore);
    let grantAtDelete: unknown = "not called";
    vi.spyOn(e.gbpStore, "deleteReviews").mockImplementation(async (c, ids) => {
      grantAtDelete = await e.gbpStore.activeGrant(SLUG, "reviews");
      await real(c, ids);
    });
    await off(e);
    expect(grantAtDelete).toBeNull();
  });

  it("keeps the reviews while site_reviews is live", async () => {
    const e = await replyOnly();
    await siteGrant(e.gbpStore);
    expect(await off(e)).toBe("consent_off");
    expect(await e.left()).toEqual(e.cached.map((r) => r.id));
  });

  it("retries a failed delete, and reports one that keeps failing", async () => {
    const e = await replyOnly();
    const alert = vi.fn();
    const del = vi.spyOn(e.gbpStore, "deleteReviews").mockRejectedValue(new Error("db down"));
    expect(await off(e, alert)).toBe("consent_off");
    expect(del).toHaveBeenCalledTimes(WITHDRAW_TRIES);
    expect(alert).toHaveBeenCalledWith({ event: "review_reply.delete_failed", tenant: SLUG });
    expect(await e.left()).toHaveLength(e.cached.length);
    del.mockRestore();
    expect(await withdrawReplyContent(SLUG, { gbpStore: e.gbpStore, replies: e.replies })).toEqual({ status: "deleted", removed: e.cached.length, held: 0 });
  });

  it.each(["claimed", "given back"])("keeps the review of a %s post, whose answer is not known", async (kind) => {
    const e = await replyOnly();
    const approved: ReviewReplyRow = { ...e.row, status: "approved", approvedBy: OWNER, approvedAt: NOW.toISOString(), approvedTextHash: "a".repeat(64) };
    expect(await e.replies.swap(e.row, kind === "claimed" ? claimOf(approved, NOW) : releasedOf(approved))).toBe(true);
    const alert = vi.fn();
    await off(e, alert);
    expect(await e.left()).toEqual([e.id]);
    expect(alert).toHaveBeenCalledWith({ event: "review_reply.delete_held", tenant: SLUG, held: "1" });
  });
});

describe("the daily sweep", () => {
  const sweep = (e: Awaited<ReturnType<typeof replyOnly>>, plan: boolean, pack = "trades_replacement") =>
    sweepReplyContent({ gbpStore: e.gbpStore, replies: e.replies, planAllows: async () => plan, packOf: async () => pack, alert: vi.fn(), now: () => NOW });

  it("leaves a reply-only Command customer alone", async () => {
    const e = await replyOnly();
    expect(await sweep(e, true)).toEqual({ removed: 0, held: 0, failed: 0 });
    expect(await e.left()).toHaveLength(e.cached.length);
  });

  it.each([
    ["left Command", false, "trades_replacement"],
    ["became a health practice", true, "medical_dental"],
  ])("revokes and deletes for one who %s", async (_why, plan, pack) => {
    const e = await replyOnly();
    expect(await sweep(e, plan, pack)).toMatchObject({ removed: e.cached.length, failed: 0 });
    expect(await e.left()).toEqual([]);
    expect(await e.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
  });

  it("finishes a delete that failed after the revoke", async () => {
    const e = await replyOnly();
    await e.gbpStore.revokeGrants(SLUG, ["reviews"], NOW);
    expect(await sweep(e, true)).toMatchObject({ removed: e.cached.length });
  });

  it("a failed sweep fails the purge cron, so ops hears of it", async () => {
    const e = await replyOnly();
    const deps = { env: {}, backend: () => "postgres" as const, store: () => e.gbpStore, now: () => NOW };
    expect(await runGbpPurge({ ...deps, sweepReplies: async () => ({ removed: 0, held: 0, failed: 1 }) })).toEqual({ status: "failed" });
    expect(await runGbpPurge({ ...deps, sweepReplies: async () => ({ removed: 2, held: 0, failed: 0 }) })).toMatchObject({ status: "purged" });
  });
});
