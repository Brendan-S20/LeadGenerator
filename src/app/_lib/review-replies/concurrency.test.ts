import { describe, expect, it, vi } from "vitest";
import type { ReviewReplyPoster } from "@/lib/reviews/publish";
import { hashReplyText, reviewVersionOf } from "@/lib/reviews/reply-state";
import { REPLY_MESSAGES } from "./copy";
import { draftNewReplies } from "./drafts";
import { approveReply, CLAIM_HOLD_MS, editReply, postApprovedReplies, skipReply } from "./owner";
import { claimOf, isClaimed, releasedOf, storableReplyText, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, SLUG } from "./testing";

/**
 * Issue #69: one approval posts at most once, and an edit the table cannot hold
 * leaves the old approval alone. Memory store; `store.pg.test.ts` runs the same
 * cases on postgres. The poster is a stub; nothing reaches Google.
 */

const R1 = `${SLUG}-r1`;
const ON = { enabled: true, now: () => NOW, packOf: async () => "trades_replacement" } as const;
const TEXT = "Thank you for the kind words.";
const act = { reviewId: R1, userId: OWNER };

async function setup() {
  const env = await connected();
  await draftNewReplies(
    { connection: env.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: env.gbpStore, replies: env.replies, now: () => NOW },
  );
  const replyToReview = vi.fn<ReviewReplyPoster["replyToReview"]>(async () => undefined);
  const alert = vi.fn();
  const off = { ...ON, gbpStore: env.gbpStore, replies: env.replies };
  const pub = { ...off, publishEnabled: true, gbp: { replyToReview, getReview: env.gbp.getReview }, alert, notifyPosted: async () => true };
  const row = async () => (await env.replies.get(SLUG, R1))!;
  const approve = () => approveReply(SLUG, COMMAND, { ...act, text: TEXT }, off);
  return { ...env, replyToReview, alert, off, pub, row, approve };
}

/** The store, answering `list` with what it held before `between` ran: a retry holding a stale approval. */
function staleList(replies: ReviewRepliesStore, between: () => Promise<unknown>): ReviewRepliesStore {
  return {
    ...replies,
    async list(slug) {
      const snapshot = await replies.list(slug);
      await between();
      return snapshot;
    },
  };
}

describe("an edit the table cannot hold", () => {
  const BAD = [
    ["only spaces", "     "],
    ["one character", "k"],
    ["one emoji (one code point)", "\u{1F44D}"],
    ["over 1,000 characters", "a".repeat(1001)],
    ["a NUL", "Thank you\u0000."],
    ["a lone surrogate", "Thank you \ud800."],
  ] as const;

  it.each(BAD)("%s: edit and approve refuse, say the approval stands, and write nothing", async (_name, text) => {
    const s = await setup();
    expect(await s.approve()).toBe("approved");
    const before = await s.row();
    expect(await editReply(SLUG, COMMAND, { ...act, text }, s.off)).toBe("edit_refused_approved");
    expect(await approveReply(SLUG, COMMAND, { ...act, text }, s.pub)).toBe("edit_refused_approved");
    expect(await s.row()).toEqual(before);
    expect(s.replyToReview).not.toHaveBeenCalled();
    expect(REPLY_MESSAGES.edit_refused_approved.line).toMatch(/still approved/);
  });

  it("on a draft the refusal claims no approval", async () => {
    const s = await setup();
    const before = await s.row();
    expect(await editReply(SLUG, COMMAND, { ...act, text: "  " }, s.off)).toBe("edit_refused");
    expect(await approveReply(SLUG, COMMAND, { ...act, text: "  " }, s.off)).toBe("edit_refused");
    expect(await s.row()).toEqual(before);
  });

  it.each(BAD)("%s: the memory store refuses the write itself", async (_name, text) => {
    const s = await setup();
    const before = await s.row();
    await expect(s.replies.swap(before, { ...before, text })).rejects.toThrow(/review_replies_draft_length/);
    await expect(s.replies.insertIfAbsent({ ...before, reviewId: "new", text })).rejects.toThrow(/review_replies_draft_length/);
    expect(await s.row()).toEqual(before);
  });

  it("the bounds are inclusive", () => {
    expect(["ok", "a".repeat(1000), "\u{1F44D}".repeat(1000)].map(storableReplyText)).toEqual([true, true, true]);
  });
});

describe("one approval posts at most once", () => {
  it("two parallel approveReply calls make exactly 1 poster call", async () => {
    const s = await setup();
    const results = await Promise.all([1, 2].map(() => approveReply(SLUG, COMMAND, { ...act, text: TEXT }, s.pub)));
    expect(s.replyToReview).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r === "posted")).toHaveLength(1);
    expect(["stale", "posting", "not_found"]).toContain(results.find((r) => r !== "posted"));
    expect((await s.row()).status).toBe("published");
    expect(await s.gbpStore.actions(SLUG)).toHaveLength(1);
  });

  it("two parallel retries make exactly 1 poster call", async () => {
    const s = await setup();
    await s.approve();
    const runs = await Promise.all([1, 2].map(() => postApprovedReplies(SLUG, COMMAND, s.pub)));
    expect(s.replyToReview).toHaveBeenCalledTimes(1);
    expect(runs.map((r) => (r.status === "ran" ? [r.posted, r.failed] : null)).sort()).toEqual([[0, 0], [1, 0]]);
  });

  it("out of time: nothing is claimed or posted, the reply stays approved for the next run", async () => {
    const s = await setup();
    await s.approve();
    const before = await s.row();
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, outOfTime: () => true })).toEqual({ status: "ran", posted: 0, failed: 0, cutShort: true });
    expect(s.replyToReview).not.toHaveBeenCalled();
    expect(await s.row()).toEqual(before);
    expect(await postApprovedReplies(SLUG, COMMAND, s.pub)).toEqual({ status: "ran", posted: 1, failed: 0 });
  });

  it("while the post is in flight, retry, edit, approve and skip leave it alone", async () => {
    const s = await setup();
    await s.approve();
    let release!: () => void;
    let started!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    s.replyToReview.mockImplementationOnce(() => {
      started();
      return new Promise<void>((r) => (release = r));
    });
    const first = postApprovedReplies(SLUG, COMMAND, s.pub);
    await inFlight;
    expect(await postApprovedReplies(SLUG, COMMAND, s.pub)).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(await editReply(SLUG, COMMAND, { ...act, text: "Other words." }, s.off)).toBe("posting");
    expect(await approveReply(SLUG, COMMAND, { ...act, text: "Other words." }, s.pub)).toBe("posting");
    expect(await skipReply(SLUG, COMMAND, act, s.off)).toBe("posting");
    release();
    expect(await first).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(s.replyToReview).toHaveBeenCalledTimes(1);
    expect(await s.row()).toMatchObject({ status: "published", text: TEXT });
  });

  it.each([
    ["edit", "drafted"],
    ["skip", "rejected"],
  ] as const)("a stale approval does not post after an %s", async (kind, status) => {
    const s = await setup();
    await s.approve();
    const replies = staleList(s.replies, async () => {
      if (kind === "edit") expect(await editReply(SLUG, COMMAND, { ...act, text: "Other words." }, s.off)).toBe("saved");
      else expect(await skipReply(SLUG, COMMAND, act, s.off)).toBe("skipped");
    });
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, replies })).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(s.replyToReview).not.toHaveBeenCalled();
    expect((await s.row()).status).toBe(status);
  });

  it("a stale approval does not post after an edit and a new approval of other words", async () => {
    const s = await setup();
    await s.approve();
    const replies = staleList(s.replies, () => approveOther(s));
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, replies })).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(s.replyToReview).not.toHaveBeenCalled();
    expect(await s.row()).toMatchObject({ status: "approved", approvedTextHash: hashReplyText("Other words.", reviewVersionOf({ rating: 5, comment: "Fixed our water heater the same day." })) });
  });

  it("a stale approval does not post after a retry posted it", async () => {
    const s = await setup();
    await s.approve();
    const replies = staleList(s.replies, () => postApprovedReplies(SLUG, COMMAND, s.pub));
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, replies })).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(s.replyToReview).toHaveBeenCalledTimes(1);
  });

  it("a stale approval does not post after a retry failed; a fresh read does", async () => {
    const s = await setup();
    await s.approve();
    s.replyToReview.mockRejectedValueOnce(new Error("unavailable"));
    const replies = staleList(s.replies, () => postApprovedReplies(SLUG, COMMAND, s.pub));
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, replies })).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(s.replyToReview).toHaveBeenCalledTimes(1);
    expect(await postApprovedReplies(SLUG, COMMAND, s.pub)).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(s.replyToReview).toHaveBeenCalledTimes(2);
  });

  it("a skip that read the row before the claim says stale, not skipped", async () => {
    const s = await setup();
    await s.approve();
    const free = await s.row();
    const replies: ReviewRepliesStore = {
      ...s.replies,
      async get(slug, id) {
        const read = await s.replies.get(slug, id);
        expect(await s.replies.swap(free, claimOf(free, NOW))).toBe(true);
        return read;
      },
    };
    expect(await skipReply(SLUG, COMMAND, act, { ...s.off, replies })).toBe("stale");
    expect((await s.row()).status).toBe("approved");
  });

  it("a post the row cannot record is never posted again; the owner can skip once the claim is old", async () => {
    const s = await setup();
    await s.approve();
    const replies: ReviewRepliesStore = {
      ...s.replies,
      swap: async (expected, next) => {
        if (next.status === "published") throw new Error("database down");
        return s.replies.swap(expected, next);
      },
    };
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, replies })).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(isClaimed(await s.row())).toBe(true);
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ event: "review_reply.post_not_saved", review: R1 }));
    const later = () => new Date(NOW.getTime() + CLAIM_HOLD_MS + 1);
    expect(await postApprovedReplies(SLUG, COMMAND, { ...s.pub, now: later })).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ event: "review_reply.stuck_claim", review: R1 }));
    expect(s.replyToReview).toHaveBeenCalledTimes(1);
    expect(await skipReply(SLUG, COMMAND, act, { ...s.off, now: later })).toBe("skipped");
  });

  it("claim and release versions: free, held, then free at an older version", () => {
    const at = NOW.toISOString();
    const free = { status: "approved", approvedAt: at, updatedAt: at } as ReviewReplyRow;
    expect([isClaimed(free), isClaimed(claimOf(free, NOW)), isClaimed(releasedOf(free))]).toEqual([false, true, false]);
    expect(releasedOf(free).updatedAt).not.toBe(free.updatedAt);
  });
});

async function approveOther(s: Awaited<ReturnType<typeof setup>>): Promise<void> {
  expect(await approveReply(SLUG, COMMAND, { ...act, text: "Other words." }, s.off)).toBe("approved");
}
