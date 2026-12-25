import { describe, expect, it, vi } from "vitest";
import type { TransactionalEmail } from "@/lib/providers/types";
import { syncReviewsThenDraft } from "./after-sync";
import { ACCOUNT_URL, connected, NOW, SLUG } from "./testing";

/**
 * Issue #69: after a location's reviews are cached, the drafting run starts.
 * Fakes only: the fake Business Profile, the memory stores, a mocked email.
 */

const ARGS = { tier: "command" as const, pack: "trades_replacement" as const, businessName: "Woodward Plumbing", services: ["Water heaters"], ownerEmail: "owner@woodwardplumbing.test", accountUrl: ACCOUNT_URL };

function mockEmail(): TransactionalEmail & { send: ReturnType<typeof vi.fn> } {
  return { kind: "transactional", send: vi.fn(async () => {}) } as TransactionalEmail & { send: ReturnType<typeof vi.fn> };
}

describe("syncReviewsThenDraft", () => {
  it("with both flags off in code, the sync is refused and nothing is drafted or emailed", async () => {
    const { gbpStore, replies, connection, gbp } = await connected();
    const cache = vi.spyOn(gbpStore, "cacheReviews");
    const reviews = vi.spyOn(gbpStore, "reviews");
    const email = mockEmail();
    const run = await syncReviewsThenDraft(connection, ARGS, { sync: { store: gbpStore, gbp }, drafts: { replies, email } });
    expect(run).toEqual({ sync: { status: "refused", reason: "disabled" }, drafts: null });
    expect(cache).not.toHaveBeenCalled();
    expect(reviews).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("a cached sync with the reply flag off is refused before any review is read, and sends nothing", async () => {
    const { gbpStore, replies, connection, gbp } = await connected();
    const reviews = vi.spyOn(gbpStore, "reviews");
    const email = mockEmail();
    const run = await syncReviewsThenDraft(connection, ARGS, { sync: { enabled: true, store: gbpStore, gbp, now: () => NOW }, drafts: { replies, email } });
    expect(run.sync.status).toBe("synced");
    expect(run.drafts).toEqual({ status: "refused", reason: "disabled" });
    expect(reviews).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("a refused sync starts no drafting run, even with drafting on", async () => {
    const { gbpStore, replies, connection, gbp } = await connected({ grantReviews: false });
    await gbpStore.revokeGrants(SLUG, ["site_reviews"], NOW);
    const email = mockEmail();
    const run = await syncReviewsThenDraft(connection, ARGS, { sync: { enabled: true, store: gbpStore, gbp }, drafts: { enabled: true, replies, email } });
    expect(run).toEqual({ sync: { status: "refused", reason: "no_consent" }, drafts: null });
    expect(email.send).not.toHaveBeenCalled();
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("with both on in a test, drafts land in the fake store for what was just cached, and nothing reaches Google", async () => {
    const { gbpStore, replies, connection, gbp } = await connected();
    const writesBefore = gbp.writes.length;
    const run = await syncReviewsThenDraft(connection, ARGS, { sync: { enabled: true, store: gbpStore, gbp, now: () => NOW }, drafts: { enabled: true, replies, now: () => NOW } });
    expect(run.sync.status).toBe("synced");
    expect(run.drafts?.status).toBe("drafted");
    const cachedIds = (await gbpStore.reviews(connection.id)).filter((r) => !r.ownerReply?.trim()).map((r) => r.id).sort();
    const created = run.drafts?.status === "drafted" ? [...run.drafts.created].sort() : [];
    expect(created.length).toBeGreaterThan(0);
    expect(created).toEqual(cachedIds);
    const stored = await replies.list(SLUG);
    expect(stored.map((r) => r.reviewId).sort()).toEqual(cachedIds);
    expect(stored.every((r) => r.source === "template" && r.publishedAt === null)).toBe(true);
    expect(gbp.writes.length).toBe(writesBefore);
  });

  it("the reply grant alone refreshes the cache and drafts, reading no profile and keeping no snapshot", async () => {
    const { gbpStore, replies, connection, gbp } = await connected();
    await gbpStore.revokeGrants(SLUG, ["site_reviews"], NOW);
    const profile = vi.spyOn(gbp, "getLocation");
    const cache = vi.spyOn(gbpStore, "cacheReviews");
    const run = await syncReviewsThenDraft(connection, ARGS, { sync: { enabled: true, store: gbpStore, gbp, now: () => NOW }, drafts: { enabled: true, replies, now: () => NOW } });
    expect(run.sync.status).toBe("synced");
    expect(run.drafts).toMatchObject({ status: "drafted" });
    expect((await replies.list(SLUG)).length).toBeGreaterThan(0);
    expect(profile).not.toHaveBeenCalled();
    expect(cache.mock.calls[0]![3]).toBeNull();
  });

  it.each([
    ["drafting is off", undefined, ARGS],
    ["the plan gets no drafts", true, { ...ARGS, tier: "growth" as const }],
    ["the business is a health practice", true, { ...ARGS, pack: "medical_dental" as const }],
  ])("the reply grant alone caches nothing when %s", async (_why, enabled, args) => {
    const { gbpStore, replies, connection, gbp } = await connected();
    await gbpStore.revokeGrants(SLUG, ["site_reviews"], NOW);
    const reads = vi.spyOn(gbp, "listReviews");
    const run = await syncReviewsThenDraft(connection, args, { sync: { enabled: true, store: gbpStore, gbp }, drafts: { enabled, replies } });
    expect(run).toEqual({ sync: { status: "refused", reason: "no_consent" }, drafts: null });
    expect(reads).not.toHaveBeenCalled();
  });
});

describe("only reviews posted after the reply grant are drafted (#69)", () => {
  it("skips a review posted before or at the grant, and drafts the one posted after", async () => {
    const { gbpStore, replies, connection, gbp } = await connected({ grantReviews: false });
    const [first] = await gbpStore.reviews(connection.id);
    const review = (id: string, createdAt: string) => ({ ...first!, id, createdAt: new Date(createdAt) });
    gbp.setReviews(connection.ref, { reviews: [review("before", "2026-11-08T11:59:59Z"), review("at", "2026-11-08T12:00:00Z"), review("after", "2026-11-08T12:00:01Z")] });
    await gbpStore.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: "owner", grantedAt: new Date("2026-11-08T12:00:00Z"), method: "portal_toggle", evidence: "test" });
    const run = await syncReviewsThenDraft(connection, ARGS, { sync: { enabled: true, store: gbpStore, gbp, now: () => NOW }, drafts: { enabled: true, replies, now: () => NOW } });
    expect(run.drafts).toMatchObject({ status: "drafted", created: ["after"] });
  });
});
