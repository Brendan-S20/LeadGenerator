import { describe, expect, it } from "vitest";
import { draftNewReplies } from "./drafts";
import { approveReply, ownerReplyView, postApprovedReplies } from "./owner";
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
  const customerEdits = async (change: { rating?: number; comment?: string }) => {
    const cached = await e.gbpStore.reviews(e.connection.id);
    await e.gbpStore.replaceReviews(e.connection.id, cached.map((r) => (r.id === R1 ? { ...r, ...change } : r)));
  };
  const item = async () => {
    const view = await ownerReplyView(SLUG, COMMAND, deps);
    if (view.kind !== "ready") throw new Error(view.kind);
    return view.pending.find((i) => i.reviewId === R1)!;
  };
  const approve = (seen?: string) => approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER, seen }, deps);
  return { ...e, deps, text, customerEdits, item, approve };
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
