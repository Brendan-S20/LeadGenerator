import { describe, expect, it, vi } from "vitest";
import { GbpError } from "@/lib/providers/gbp/errors";
import { editReply, postApprovedReplies, skipReply } from "./owner";
import { runReviewPostBatch } from "./post-batch";
import { act, LATER, R1, recoveryEnv } from "./recovery-testing";
import { COMMAND, NOW, SLUG } from "./testing";

/**
 * Issue #69: the durable record of each call to Google, and what an open one
 * turns into. Google is the fake; no request leaves the process.
 */


describe("F1: a reply found on Google whose log write fails once", () => {
  it("is given back and retried, then logged and announced once", async () => {
    let failing = false;
    const e = await recoveryEnv({ failLogAction: () => failing });
    await e.lost();
    failing = true;
    expect(await e.retry()).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect((await e.row()).status).toBe("approved");
    expect(e.notifyPosted).not.toHaveBeenCalled();
    failing = false;
    expect(await e.retry()).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(await e.row()).toMatchObject({ status: "published" });
    expect((await e.row()).actionLogId).toBeTruthy();
    expect(await e.logged()).toHaveLength(1);
    expect(e.notifyPosted).toHaveBeenCalledTimes(1);
    expect(e.gbp.writes).toEqual([]);
  });
});

describe("F2: a try that never reached Google is not ours", () => {
  it("does not credit a reply the owner pasted after the disconnect check stopped the post", async () => {
    const e = await recoveryEnv();
    vi.spyOn(e.gbpStore, "liveConnectionForLocation").mockResolvedValueOnce(null);
    expect(await e.approve()).toBe("post_failed");
    await e.googleShows(e.text);
    await e.retry();
    expect(await e.row()).toMatchObject({ status: "rejected", actionLogId: null });
    expect(await e.logged()).toEqual([]);
    expect(e.notifyPosted).not.toHaveBeenCalled();
    expect(e.gbp.writes).toEqual([]);
  });

  it.each(["rate_limited", "unauthorized", "not_found", "invalid_request"] as const)("nor after Google refused it (%s)", async (kind) => {
    const e = await recoveryEnv();
    e.gbp.failNext(kind);
    expect(await e.approve()).toBe("post_failed");
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
    await e.googleShows(e.text);
    await e.retry();
    expect((await e.row()).status).toBe("rejected");
    expect(e.notifyPosted).not.toHaveBeenCalled();
  });

  it("a later refusal keeps the record of an earlier lost answer, with its time", async () => {
    const e = await recoveryEnv();
    e.gbp.failNext("unavailable");
    await e.approve();
    e.clock.now = LATER;
    e.gbp.failNext("rate_limited");
    await e.retry();
    expect(await e.replies.attempts.list(SLUG)).toMatchObject([{ reviewId: R1, attemptedAt: NOW.toISOString() }]);
  });
});

describe("the record of a try", () => {
  it("is written before the call, and with none (no table) nothing is sent", async () => {
    const e = await recoveryEnv();
    const open = vi.spyOn(e.replies.attempts, "open").mockRejectedValue(new Error('relation "review_reply_attempts" does not exist'));
    expect(await e.approve()).toBe("post_failed");
    expect(open).toHaveBeenCalledTimes(1);
    expect(e.gbp.writes).toEqual([]);
    expect((await e.row()).status).toBe("approved");
  });

  it("is gone once the post is recorded", async () => {
    const e = await recoveryEnv();
    expect(await e.approve()).toBe("posted");
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
  });

  it("dates a recovered post, its log row and its notice at the try", async () => {
    const e = await recoveryEnv();
    await e.lost();
    e.clock.now = new Date(NOW.getTime() + 24 * 3_600_000);
    await e.retry();
    expect((await e.row()).publishedAt).toBe(NOW.toISOString());
    expect((await e.logged())[0]!.performedAt).toEqual(NOW);
    expect(e.notifyPosted).toHaveBeenCalledWith(SLUG, R1, NOW);
  });
});

describe("skip and edit settle an open try first", () => {
  it.each([
    ["skip", (e: Awaited<ReturnType<typeof recoveryEnv>>) => skipReply(SLUG, COMMAND, act, e.deps)],
    ["edit", (e: Awaited<ReturnType<typeof recoveryEnv>>) => editReply(SLUG, COMMAND, { ...act, text: "Thank you, we appreciate it." }, e.deps)],
  ] as const)("%s: a reply that landed is recorded as posted instead", async (_name, run) => {
    const e = await recoveryEnv();
    await e.lost();
    expect(await run(e)).toBe("posted");
    expect(await e.row()).toMatchObject({ status: "published", text: e.text });
    expect(await e.logged()).toHaveLength(1);
    expect(e.notifyPosted).toHaveBeenCalledTimes(1);
  });

  it("skips when Google does not show it", async () => {
    const e = await recoveryEnv();
    e.gbp.failNext("unavailable");
    await e.approve();
    expect(await skipReply(SLUG, COMMAND, act, e.deps)).toBe("skipped");
    // It may still appear, so the record stays.
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });

  it("changes nothing while Google cannot be read", async () => {
    const e = await recoveryEnv();
    await e.lost();
    e.gbp.failNextReviewRead("unavailable");
    expect(await skipReply(SLUG, COMMAND, act, e.deps)).toBe("failed");
    expect((await e.row()).status).toBe("approved");
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });
});

describe("an open try is swept without a write to Google", () => {
  type Env = Awaited<ReturnType<typeof recoveryEnv>>;
  const gone = (e: Env) => e.gbpStore.replaceReviews(e.connection.id, []);

  it.each([
    ["the plan was downgraded", async (_e: Env): Promise<void> => {}, { state: "active", tier: "growth" }, { status: "refused" }],
    ["the review left the cache", async (e: Env): Promise<void> => void (await gone(e)), COMMAND, { status: "ran", posted: 1, failed: 0 }],
  ] as const)("when %s", async (_name, change, subscription, outcome) => {
    const e = await recoveryEnv();
    await e.lost();
    await change(e);
    e.clock.now = LATER;
    expect(await postApprovedReplies(SLUG, subscription, e.deps)).toEqual(outcome);
    expect(await e.logged()).toHaveLength(1);
    expect(e.notifyPosted).toHaveBeenCalledWith(SLUG, R1, NOW);
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
    expect(e.gbp.writes).toEqual([]);
  });

  it("records a claim that was never given back", async () => {
    const e = await recoveryEnv();
    const swap = e.replies.swap.bind(e.replies);
    const stuck = vi.spyOn(e.replies, "swap").mockImplementation(async (expected, next) => {
      if (next.updatedAt < expected.updatedAt) throw new Error("database down");
      return swap(expected, next);
    });
    await e.lost();
    stuck.mockRestore();
    e.clock.now = LATER;
    expect(await e.retry()).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect((await e.row()).status).toBe("published");
    expect(e.gbp.writes).toEqual([]);
  });

  it.each([
    ["the profile was disconnected", async (e: Env): Promise<void> => void (await e.gbpStore.revokeConnection(e.connection.id, NOW))],
    ["reply consent was withdrawn", async (e: Env): Promise<void> => void (await e.gbpStore.revokeGrants(SLUG, ["reviews"], NOW))],
  ] as const)("makes no Google call once %s", async (_name, change) => {
    const e = await recoveryEnv();
    await e.lost();
    await change(e);
    const read = vi.spyOn(e.gbp, "getReview");
    e.clock.now = LATER;
    expect(await e.retry()).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(read).not.toHaveBeenCalled();
    expect(e.alert).toHaveBeenCalledWith({ event: "review_reply.attempt_unconfirmed", tenant: SLUG, review: R1 });
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });

  it("looks again for 24 hours before dropping a try that does not show", async () => {
    const e = await recoveryEnv();
    e.gbp.failNext("unavailable");
    await e.approve();
    await gone(e);
    vi.spyOn(e.gbp, "getReview").mockRejectedValue(new GbpError("not_found", "gone", 404));
    e.clock.now = new Date(NOW.getTime() + 23 * 3_600_000);
    await e.retry();
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
    e.clock.now = new Date(NOW.getTime() + 25 * 3_600_000);
    await e.retry();
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
    expect(e.notifyPosted).not.toHaveBeenCalled();
  });

  it("the daily job reaches a tenant its plan list no longer holds", async () => {
    const post = vi.fn(async () => ({ status: "refused" as const }));
    await runReviewPostBatch({ enabled: true, tenants: async () => [], attemptTenants: async () => [SLUG], subscription: async () => ({ state: "canceled", tier: "command" }), post });
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe("one post, one notice key", () => {
  it("a re-sent reply recovered later asks for its notice at the same time as the send did", async () => {
    const e = await recoveryEnv();
    // The first try never lands; the retry, later, does.
    e.gbp.failNext("unavailable");
    expect(await e.approve()).toBe("post_failed");
    e.clock.now = LATER;
    vi.spyOn(e.replies.attempts, "close").mockRejectedValueOnce(new Error("db down"));
    await e.retry().catch(() => {});
    expect(e.gbp.writes).toHaveLength(1);
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
    await e.googleShows(e.text);
    e.clock.now = new Date(LATER.getTime() + 24 * 3_600_000);
    await e.retry();
    expect(e.notifyPosted.mock.calls.length).toBeGreaterThan(1);
    expect(new Set(e.notifyPosted.mock.calls.map((c) => c[2].toISOString()))).toEqual(new Set([LATER.toISOString()]));
  });
});
