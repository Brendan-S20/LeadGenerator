import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewReplyPoster } from "@/lib/reviews/publish";
import type { ReviewReplyGbp } from "./wiring";
import { draftNewReplies } from "./drafts";
import { approveReply, postApprovedReplies, skipReply } from "./owner";
import { idFreeAlert, runReviewPostBatch } from "./post-batch";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, SLUG } from "./testing";

/**
 * Issue #69: the daily post of owner-approved replies. Google is the fake
 * adapter; fetch is stubbed to throw, so no live HTTP can happen. No sender
 * exists anywhere in this path, so no email goes.
 */

const R1 = `${SLUG}-r1`;
const R2 = `${SLUG}-r2`;
const R4 = `${SLUG}-r4`;
const R5 = `${SLUG}-r5`;
const ON = { enabled: true, now: () => NOW, packOf: async () => "trades_replacement" } as const;

const fetchSpy = vi.fn(async () => {
  throw new Error("no live HTTP in tests");
});
vi.stubGlobal("fetch", fetchSpy);

afterEach(() => {
  vi.doUnmock("@/app/_lib/gbp/flag");
  vi.doUnmock("./flag");
  vi.doUnmock("./wiring");
  vi.doUnmock("@/app/_lib/gbp/wiring");
  vi.doUnmock("@/app/_lib/ops/reply-draft-tenants");
  vi.doUnmock("@/app/_lib/billing/store");
  vi.resetModules();
});

/** Production deps with the two flags set as given; every outside reach is a spy. */
async function productionWith(gbpEnabled: boolean, repliesLive: boolean) {
  vi.resetModules();
  const spies = {
    tenants: vi.fn(async () => [SLUG]),
    subscription: vi.fn(async () => ({ ...COMMAND, ownerEmail: null })),
    livePoster: vi.fn(() => {
      throw new Error("poster built");
    }),
    // The retention limit (30 days) runs with the switches off: it lists open attempts and nothing else.
    replyWiring: vi.fn(() => ({ replies: { attempts: { tenants: async () => [] } } })),
    liveManagerAdapters: vi.fn(() => {
      throw new Error("Google adapter built");
    }),
  };
  vi.doMock("@/app/_lib/gbp/flag", () => ({ GBP_ENABLED: gbpEnabled }));
  vi.doMock("./flag", () => ({ REVIEW_REPLIES_LIVE: repliesLive }));
  vi.doMock("./wiring", () => ({ livePoster: spies.livePoster, replyWiring: spies.replyWiring }));
  vi.doMock("@/app/_lib/gbp/wiring", async (orig) => ({ ...(await orig<object>()), liveManagerAdapters: spies.liveManagerAdapters, appGbpStore: () => null }));
  vi.doMock("@/app/_lib/ops/reply-draft-tenants", () => ({ loadReplyDraftTenantSlugs: spies.tenants }));
  vi.doMock("@/app/_lib/billing/store", async (orig) => ({ ...(await orig<object>()), loadSubscription: spies.subscription }));
  const mod = await import("./post-batch");
  return { outcome: await mod.runReviewPostBatch(mod.defaultReviewPostBatchDeps()), spies };
}

describe("review post batch, flags off", () => {
  it.each([
    ["both flags false (as in code)", false, false],
    ["GBP_ENABLED true, REVIEW_REPLIES_LIVE false", true, false],
    ["GBP_ENABLED false, REVIEW_REPLIES_LIVE true", false, true],
  ])("%s: answers off; no tenant list, no subscription, no reply row, no poster, no Google call", async (_name, gbpEnabled, repliesLive) => {
    const { outcome, spies } = await productionWith(gbpEnabled, repliesLive);
    expect(outcome).toEqual({ status: "off" });
    const { replyWiring, ...others } = spies;
    expect(replyWiring).toHaveBeenCalledTimes(1);
    for (const spy of Object.values(others)) expect(spy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with the real flags, the production deps answer off", async () => {
    vi.resetModules();
    const mod = await import("./post-batch");
    expect(await mod.runReviewPostBatch(mod.defaultReviewPostBatchDeps())).toEqual({ status: "off" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("review post batch, both flags forced on inside this test only", () => {
  async function seeded() {
    const env = await connected();
    // Five reviews: r1 approved after an owner edit, r2 skipped, r4 left pending, r5 approved but since replied to on Google, r3 already replied.
    const base = await env.gbpStore.reviews(env.connection.id);
    const extra = (id: string, comment: string) => ({ id, author: "Pat", rating: 5 as const, comment, createdAt: new Date("2026-11-05T15:00:00Z"), connectionId: env.connection.id, fetchedAt: NOW });
    await env.gbpStore.replaceReviews(env.connection.id, [...base, extra(R4, "Great crew."), extra(R5, "On time.")]);
    await draftNewReplies(
      { connection: env.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
      { enabled: true, gbpStore: env.gbpStore, replies: env.replies, now: () => NOW },
    );
    return env;
  }

  it("offers only the approved row, with the owner's approved text; pending and skipped rows are never offered; a reply already on Google is retired", async () => {
    const { gbpStore, replies, connection, gbp } = await seeded();
    const drafted1 = (await replies.get(SLUG, R1))!.text;
    const ownerText = "Thank you for trusting us with your water heater. We are glad it was fixed the same day.";
    expect(ownerText).not.toBe(drafted1);
    // Approve with the owner's edited words (saved before the approval). Flags for posting stay off here, so nothing posts yet.
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text: ownerText, userId: OWNER }, { ...ON, gbpStore, replies })).toBe("approved");
    expect(await skipReply(SLUG, COMMAND, { reviewId: R2, userId: OWNER }, { ...ON, gbpStore, replies })).toBe("skipped");
    expect(await approveReply(SLUG, COMMAND, { reviewId: R5, text: (await replies.get(SLUG, R5))!.text, userId: OWNER }, { ...ON, gbpStore, replies })).toBe("approved");
    // The owner then replied to r5 directly on Google; the next sync caches that reply.
    const cached = await gbpStore.reviews(connection.id);
    await gbpStore.replaceReviews(connection.id, cached.map((r) => (r.id === R5 ? { ...r, ownerReply: "Thanks!" } : r)));
    const pendingBefore = (await replies.get(SLUG, R4))!;
    expect(pendingBefore.status).toBe("drafted");

    const offered: { reviewId: string; body: string }[] = [];
    const poster: ReviewReplyGbp = {
      getReview: gbp.getReview,
      replyToReview: async (...args: Parameters<ReviewReplyPoster["replyToReview"]>) => {
        const [input] = args as unknown as [{ reviewId: string; body: string }];
        offered.push({ reviewId: input.reviewId, body: input.body });
        return gbp.replyToReview(...args);
      },
    };
    const outcome = await runReviewPostBatch({
      enabled: true,
      tenants: async () => [SLUG],
      subscription: async () => COMMAND,
      post: (slug, sub) => postApprovedReplies(slug, sub, { ...ON, publishEnabled: true, gbpStore, replies, gbp: poster }),
    });

    // r5's retirement counts as failed, as owner.test.ts C4 pins it, so ops hears of it once.
    expect(outcome).toEqual({ status: "ran", tenants: 1, posted: 1, refused: 0, failed: 1, deferred: 0 });
    expect(offered).toEqual([{ reviewId: R1, body: ownerText }]);
    expect(gbp.writes).toEqual([expect.objectContaining({ kind: "replyToReview", reviewId: R1, body: ownerText })]);
    expect((await replies.get(SLUG, R1))!.status).toBe("published");
    expect((await replies.get(SLUG, R2))!.status).toBe("rejected");
    expect((await replies.get(SLUG, R4))!).toEqual(pendingBefore);
    expect((await replies.get(SLUG, R5))!.status).toBe("rejected");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a Growth tenant is refused by the poster's plan rule and nothing is offered", async () => {
    const { gbpStore, replies, gbp } = await seeded();
    await approveReply(SLUG, COMMAND, { reviewId: R1, text: (await replies.get(SLUG, R1))!.text, userId: OWNER }, { ...ON, gbpStore, replies });
    const outcome = await runReviewPostBatch({
      enabled: true,
      tenants: async () => [SLUG],
      subscription: async () => ({ state: "active", tier: "growth" }),
      post: (slug, sub) => postApprovedReplies(slug, sub, { ...ON, publishEnabled: true, gbpStore, replies, gbp }),
    });
    expect(outcome).toEqual({ status: "ran", tenants: 1, posted: 0, refused: 1, failed: 0, deferred: 0 });
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!.status).toBe("approved");
  });

  it("one tenant that throws is counted failed, and the others still run", async () => {
    const post = vi.fn(async (slug: string) => {
      if (slug === "a") throw new Error("boom");
      return { status: "ran" as const, posted: 2, failed: 0 };
    });
    const outcome = await runReviewPostBatch({ enabled: true, tenants: async () => ["a", "b"], subscription: async () => COMMAND, post });
    expect(outcome).toEqual({ status: "ran", tenants: 2, posted: 2, refused: 0, failed: 1, deferred: 0 });
  });
});

describe("review post batch logging", () => {
  it("an operator alert from this job keeps the event and tenant, never a Google review id, a grant or an action-log id", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    idFreeAlert({ event: "review_reply.unrecorded_post", tenant: SLUG, review: "AbFvOqm1", grant: "g-1", actionLog: "log-1" });
    expect(err).toHaveBeenCalledTimes(1);
    const line = String(err.mock.calls[0]![0]);
    expect(JSON.parse(line)).toEqual({ event: "review_reply.unrecorded_post", tenant: SLUG });
    expect(line).not.toMatch(/AbFvOqm1|g-1|log-1|@/);
    err.mockRestore();
  });

  it("an attempt alert names the review id ops needs to settle it, and nothing more", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    idFreeAlert({ event: "review_reply.attempt_unconfirmed", tenant: SLUG, review: "AbFvOqm1", grant: "g-1" });
    expect(JSON.parse(String(err.mock.calls[0]![0]))).toEqual({ event: "review_reply.attempt_unconfirmed", tenant: SLUG, review: "AbFvOqm1" });
    err.mockRestore();
  });

  it("with the switches off, a database error other than a missing table still fails the run", async () => {
    const down = async () => {
      throw new Error("connection refused");
    };
    await expect(runReviewPostBatch({ enabled: false, expire: down } as never)).rejects.toThrow("connection refused");
  });

  it("the production deps pass only the id-free alert to the poster, no test switch", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./post-batch.ts", import.meta.url), "utf8");
    expect(src).toContain("postApprovedReplies(slug, subscription, { alert: idFreeAlert, outOfTime })");
    expect(src).not.toMatch(/\b(publishEnabled|allowDraftCopy|gbp)\s*:/);
  });
});
