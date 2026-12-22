import { describe, expect, it } from "vitest";
import { draftNewReplies } from "./drafts";
import { approveReply, ownerReplyView, postApprovedReplies } from "./owner";
import { isClaimed } from "./store";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, SLUG } from "./testing";

/**
 * Issue #69: an approval covers the review as the owner saw it. A review edited
 * afterwards gets no reply until the owner looks again. Google is the fake.
 */

const R1 = `${SLUG}-r1`;
const ON = { enabled: true, now: () => NOW, packOf: async () => "trades_replacement" } as const;

async function env() {
  const e = await connected();
  await draftNewReplies(
    { connection: e.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: e.gbpStore, replies: e.replies, now: () => NOW },
  );
  const deps = { ...ON, publishEnabled: true, gbpStore: e.gbpStore, replies: e.replies, gbp: e.gbp };
  const text = (await e.replies.get(SLUG, R1))!.text;
  /** What a daily review refresh does to the cached row (0071 upserts it in place). */
  const customerEdits = async (change: { rating?: 1; comment?: string }) => {
    const cached = await e.gbpStore.reviews(e.connection.id);
    const next = cached.map((r) => (r.id === R1 ? { ...r, ...change } : r));
    await e.gbpStore.replaceReviews(e.connection.id, next);
    e.gbp.setReviews(e.connection.ref, { reviews: next });
  };
  const item = async () => {
    const view = await ownerReplyView(SLUG, COMMAND, deps);
    if (view.kind !== "ready") throw new Error(view.kind);
    return view.pending.find((i) => i.reviewId === R1)!;
  };
  const approve = (seen?: string) => approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER, seen }, deps);
  /** A change at Google that no refresh has brought to the cache yet. */
  const changesAtGoogle = async (change: { rating?: 1; comment?: string; ownerReply?: string } | "deleted") => {
    const cached = await e.gbpStore.reviews(e.connection.id);
    const next = change === "deleted" ? cached.filter((r) => r.id !== R1) : cached.map((r) => (r.id === R1 ? { ...r, ...change } : r));
    e.gbp.setReviews(e.connection.ref, { reviews: next });
  };
  return { ...e, deps, text, customerEdits, changesAtGoogle, item, approve };
}

const EDITS = [
  ["rating and words", { rating: 1, comment: "It leaked again. Do not hire them." }],
  ["rating only", { rating: 1 }],
  ["words only", { comment: "Actually it leaked again the next day." }],
] as const;

describe("a review that changes after approval", () => {
  it.each(EDITS)("is not replied to by the retry when the customer edits the %s", async (_name, change) => {
    const { gbp, replies, deps, customerEdits, approve, item } = await env();
    gbp.failNext("unavailable");
    expect(await approve((await item()).seen)).toBe("post_failed");
    await customerEdits(change);

    expect(await postApprovedReplies(SLUG, COMMAND, deps)).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "drafted", approvedBy: null, approvedAt: null, approvedTextHash: null });
  });

  it("is shown as not approved, and posts only once the owner approves it again", async () => {
    const { gbp, deps, customerEdits, approve, item } = await env();
    gbp.failNext("unavailable");
    await approve((await item()).seen);
    await customerEdits({ rating: 1 });

    const again = await item();
    expect(again).toMatchObject({ status: "drafted", approvedAt: null, rating: 1 });
    expect(await approve(again.seen)).toBe("posted");
    expect(gbp.writes).toHaveLength(1);
    expect(await postApprovedReplies(SLUG, COMMAND, deps)).toMatchObject({ posted: 0 });
  });

  it("an unchanged review still retries and posts", async () => {
    const { gbp, deps, customerEdits, approve, item } = await env();
    gbp.failNext("unavailable");
    await approve((await item()).seen);
    await customerEdits({}); // a refresh that finds the same review

    expect(await postApprovedReplies(SLUG, COMMAND, deps)).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(gbp.writes).toHaveLength(1);
  });

  it("is not approved from a screen loaded before the edit", async () => {
    const { gbp, replies, customerEdits, approve, item } = await env();
    const { seen } = await item();
    await customerEdits({ rating: 1, comment: "It leaked again." });

    expect(await approve(seen)).toBe("stale");
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "drafted", approvedBy: null });
  });
});

describe("Google is read just before posting", () => {
  it.each(EDITS)("posts nothing and clears the approval when the customer edited the %s since the last refresh", async (_name, change) => {
    const { gbp, replies, changesAtGoogle, approve, item } = await env();
    const { seen } = await item();
    await changesAtGoogle(change);

    expect(await approve(seen)).toBe("stale");
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "drafted", approvedBy: null, approvedAt: null, approvedTextHash: null });
  });

  it("never replaces a reply Google already has", async () => {
    const { gbp, replies, changesAtGoogle, approve } = await env();
    await changesAtGoogle({ ownerReply: "Sorry to hear it." });

    expect(await approve()).toBe("already_replied");
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "rejected", approvedBy: null, approvedTextHash: null });
  });

  it.each([
    ["Google is unavailable", "unavailable"],
    ["the read is refused", "unauthorized"],
  ] as const)("posts nothing and keeps the approval when %s, and the retry posts it", async (_name, kind) => {
    const { gbp, replies, deps, approve } = await env();
    gbp.failNextReviewRead(kind);

    expect(await approve()).toBe("post_failed");
    expect(gbp.writes).toEqual([]);
    const row = (await replies.get(SLUG, R1))!;
    expect(row).toMatchObject({ status: "approved", approvedBy: OWNER });
    expect(isClaimed(row)).toBe(false);

    expect(await postApprovedReplies(SLUG, COMMAND, deps)).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(gbp.writes).toHaveLength(1);
  });

  it("posts nothing for a review Google no longer has", async () => {
    const { gbp, replies, deps, changesAtGoogle, approve } = await env();
    await changesAtGoogle("deleted");

    expect(await approve()).toBe("post_failed");
    expect(await postApprovedReplies(SLUG, COMMAND, deps)).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!.status).toBe("approved");
  });

  it("posts once when two runs both read Google before either claims", async () => {
    const { gbp, deps, approve } = await env();
    gbp.failNext("unavailable");
    expect(await approve()).toBe("post_failed");
    let waiting = 0;
    let release = () => {};
    const both = new Promise<void>((resolve) => (release = resolve));
    const slow = {
      replyToReview: gbp.replyToReview,
      getReview: async (...args: Parameters<typeof gbp.getReview>) => {
        const review = await gbp.getReview(...args);
        if (++waiting === 2) release();
        await both;
        return review;
      },
    };

    const runs = await Promise.all([1, 2].map(() => postApprovedReplies(SLUG, COMMAND, { ...deps, gbp: slow })));

    expect(waiting).toBe(2);
    expect(gbp.writes).toHaveLength(1);
    expect(runs.map((r) => (r.status === "ran" ? [r.posted, r.failed] : r.status)).sort()).toEqual([[0, 0], [1, 0]]);
  });
});
