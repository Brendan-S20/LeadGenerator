import { describe, expect, it, vi } from "vitest";
import { hashReplyText, reviewVersionOf } from "@/lib/reviews/reply-state";
import { draftNewReplies } from "./drafts";
import { approveReply, editReply, ownerReplyView, postApprovedReplies, skipReply, turnOffReplies, turnOnReplies } from "./owner";
import { REPLY_CONSENT_WORDING } from "./copy";
import { isClaimed } from "./store";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, REF, SLUG } from "./testing";

/**
 * Issue #69: the owner's list, edit, approve and skip, and the post step.
 * Google is the fake adapter; nothing here reaches Google.
 */

const R1 = `${SLUG}-r1`;
const R2 = `${SLUG}-r2`;
const ON = { enabled: true, now: () => NOW, packOf: async () => "trades_replacement" } as const;

async function drafted(opts: Parameters<typeof connected>[0] = {}) {
  const env = await connected(opts);
  await draftNewReplies(
    { connection: env.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: env.gbpStore, replies: env.replies, now: () => NOW },
  );
  return env;
}

describe("ownerReplyView", () => {
  it("is hidden with the flag off and reads nothing", async () => {
    const { gbpStore, replies } = await drafted();
    const list = vi.spyOn(replies, "list");
    const conns = vi.spyOn(gbpStore, "connections");
    expect(await ownerReplyView(SLUG, COMMAND, { gbpStore, replies })).toEqual({ kind: "hidden" });
    expect(list).not.toHaveBeenCalled();
    expect(conns).not.toHaveBeenCalled();
  });

  it.each([
    [{ state: "active", tier: "growth" }],
    [{ state: "active", tier: "foundation" }],
    [{ state: "canceled", tier: "command" }],
    [{ state: "claimed", tier: null }],
  ] as const)("is unavailable for %j", async (sub) => {
    const { gbpStore, replies } = await drafted();
    expect(await ownerReplyView(SLUG, sub, { ...ON, gbpStore, replies })).toEqual({ kind: "unavailable", consentOn: true });
  });

  it("asks for consent first, with the exact wording", async () => {
    const { gbpStore, replies } = await connected({ grantReviews: false });
    expect(await ownerReplyView(SLUG, COMMAND, { ...ON, gbpStore, replies, allowDraftCopy: true })).toEqual({ kind: "off", wording: REPLY_CONSENT_WORDING });
  });

  it("lists pending drafts with the review, newest review first", async () => {
    const { gbpStore, replies } = await drafted();
    const view = await ownerReplyView(SLUG, COMMAND, { ...ON, gbpStore, replies });
    expect(view.kind).toBe("ready");
    if (view.kind !== "ready") return;
    expect(view.pending.map((i) => [i.reviewId, i.reviewer, i.rating, i.status])).toEqual([
      [R1, "Dana Kowalski", 5, "drafted"],
      [R2, "A Google user", 1, "drafted"],
    ]);
    expect(view.done).toEqual([]);
  });

  it("drops a reply whose review left the cache (INV-6)", async () => {
    const { gbpStore, replies } = await drafted();
    await gbpStore.purgeBefore(new Date(NOW.getTime() + 1));
    const view = await ownerReplyView(SLUG, COMMAND, { ...ON, gbpStore, replies });
    expect(view).toEqual({ kind: "ready", pending: [], done: [] });
  });
});

describe("owner actions", () => {
  it("every action refuses with the flag off or on a Growth plan", async () => {
    const { gbpStore, replies } = await drafted();
    const deps = { gbpStore, replies };
    const input = { reviewId: R1, text: "Thanks, Dana.", userId: OWNER };
    expect(await approveReply(SLUG, COMMAND, input, deps)).toBe("unavailable");
    expect(await editReply(SLUG, COMMAND, input, deps)).toBe("unavailable");
    expect(await skipReply(SLUG, COMMAND, input, deps)).toBe("unavailable");
    expect(await approveReply(SLUG, { state: "active", tier: "growth" }, input, { ...ON, ...deps })).toBe("unavailable");
    expect((await replies.get(SLUG, R1))!.status).toBe("drafted");
  });

  it("another tenant cannot reach this tenant's reply", async () => {
    const { gbpStore, replies } = await drafted();
    await gbpStore.saveConnection({ tenantSlug: "other-shop", ref: { accountId: "9", locationId: "8" }, inviteId: "00000000-0000-4000-8000-000000000009", grantedAt: NOW });
    await gbpStore.grant({ tenantSlug: "other-shop", class: "reviews", grantedBy: "acct-other", grantedAt: NOW, method: "portal_toggle", evidence: "test" });
    expect(await approveReply("other-shop", COMMAND, { reviewId: R1, text: "Thanks.", userId: "acct-other" }, { ...ON, gbpStore, replies })).toBe("not_found");
    expect((await replies.get(SLUG, R1))!.status).toBe("drafted");
  });

  it("approve pins the exact text, and with publishing off nothing reaches Google", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const before = (await replies.get(SLUG, R1))!;
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text: before.text, userId: OWNER }, { ...ON, gbpStore, replies, gbp })).toBe("approved");
    const after = (await replies.get(SLUG, R1))!;
    expect(after.status).toBe("approved");
    expect(after.approvedBy).toBe(OWNER);
    expect(after.approvedTextHash).toBe(hashReplyText(before.text, reviewVersionOf({ rating: 5, comment: "Fixed our water heater the same day." })));
    expect(gbp.writes).toEqual([]);
    expect(await gbpStore.actions(SLUG)).toEqual([]);
  });

  it("approving changed text saves the owner's words first, then approves those", async () => {
    const { gbpStore, replies } = await drafted();
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text: "Thank you, Dana. Glad it's working.", userId: OWNER }, { ...ON, gbpStore, replies })).toBe("approved");
    const row = (await replies.get(SLUG, R1))!;
    expect([row.text, row.ownerEdited, row.approvedTextHash]).toEqual(["Thank you, Dana. Glad it's working.", true, hashReplyText("Thank you, Dana. Glad it's working.", reviewVersionOf({ rating: 5, comment: "Fixed our water heater the same day." }))]);
  });

  it("a rule-breaking edit is kept as a draft and cannot be approved", async () => {
    const { gbpStore, replies } = await drafted();
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text: "Sorry, Dana Kowalski. We'll refund you.", userId: OWNER }, { ...ON, gbpStore, replies })).toBe("rules");
    const row = (await replies.get(SLUG, R1))!;
    expect([row.status, row.text, row.approvedBy]).toEqual(["drafted", "Sorry, Dana Kowalski. We'll refund you.", null]);
    const view = await ownerReplyView(SLUG, COMMAND, { ...ON, gbpStore, replies });
    if (view.kind !== "ready") throw new Error(view.kind);
    expect(view.pending.find((i) => i.reviewId === R1)!.violations.map((v) => v.rule).sort()).toEqual(["promise", "reviewer_surname"]);
  });

  it("an edit after approval clears it", async () => {
    const { gbpStore, replies } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...ON, gbpStore, replies });
    expect(await editReply(SLUG, COMMAND, { reviewId: R1, text: "Thanks again, Dana.", userId: OWNER }, { ...ON, gbpStore, replies })).toBe("saved");
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "drafted", approvedBy: null, approvedTextHash: null });
  });

  it("skip posts nothing, ever", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    expect(await skipReply(SLUG, COMMAND, { reviewId: R2, userId: OWNER }, { ...ON, gbpStore, replies })).toBe("skipped");
    expect(await postApprovedReplies(SLUG, COMMAND, { ...ON, publishEnabled: true, gbpStore, replies, gbp })).toEqual({ status: "ran", posted: 0, failed: 0 });
    expect(gbp.writes).toEqual([]);
    expect(await skipReply(SLUG, COMMAND, { reviewId: R2, userId: OWNER }, { ...ON, gbpStore, replies })).toBe("not_found");
  });
});

describe("posting, with both flags forced on in the test", () => {
  const PUB = { ...ON, publishEnabled: true } as const;

  it("posts only after approval, with the grant, and logs action_log", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...PUB, gbpStore, replies, gbp })).toBe("posted");
    expect(gbp.writes).toHaveLength(1);
    expect(gbp.writes[0]).toMatchObject({ kind: "replyToReview", ref: REF, reviewId: R1, body: text });
    const [log] = await gbpStore.actions(SLUG);
    expect(log).toMatchObject({ class: "reviews", action: "replyToReview", target: R1, consentGrantId: gbp.writes[0]!.consentGrantId, notifiedAt: null });
    const row = (await replies.get(SLUG, R1))!;
    expect([row.status, row.actionLogId, row.publishedAt]).toEqual(["published", log!.id, NOW.toISOString()]);
    // R2 is still a draft: it was never posted.
    expect(gbp.writes.some((w) => w.kind === "replyToReview" && w.reviewId === R2)).toBe(false);
  });

  it("queues the 48-hour posted notice once per posted reply, and none for a refused or flag-off post (INV-2)", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    const queued: [string, string][] = [];
    const notifyPosted = async (slug: string, reviewId: string) => void queued.push([slug, reviewId]);
    // Flags off: nothing posts, nothing is queued.
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { gbpStore, replies, gbp, notifyPosted })).not.toBe("posted");
    expect(queued).toEqual([]);
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...PUB, gbpStore, replies, gbp, notifyPosted })).toBe("posted");
    expect(queued).toEqual([[SLUG, R1]]);
  });

  it("a posted notice that cannot be queued never undoes or fails the post", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    const notifyPosted = async () => {
      throw new Error("outbox down");
    };
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...PUB, gbpStore, replies, gbp, notifyPosted })).toBe("posted");
    expect((await replies.get(SLUG, R1))!.status).toBe("published");
  });

  it("the post step refuses with either flag off", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const list = vi.spyOn(replies, "list");
    expect(await postApprovedReplies(SLUG, COMMAND, { gbpStore, replies, gbp })).toEqual({ status: "refused" });
    expect(await postApprovedReplies(SLUG, COMMAND, { ...ON, gbpStore, replies, gbp })).toEqual({ status: "refused" });
    expect(list).not.toHaveBeenCalled();
  });

  it("a withdrawn grant stops an approved reply from posting", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...ON, gbpStore, replies });
    expect(await turnOffReplies(SLUG, { ...ON, gbpStore, replies })).toBe("consent_off");
    expect(await postApprovedReplies(SLUG, COMMAND, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!.status).toBe("approved");
  });

  it("a disconnect that lands while the reply is claimed posts nothing and releases the claim", async () => {
    const { gbpStore, replies, gbp, connection } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...ON, gbpStore, replies });
    const swap = replies.swap.bind(replies);
    vi.spyOn(replies, "swap").mockImplementation(async (from, to) => {
      const landed = await swap(from, to);
      await gbpStore.revokeConnection(connection.id, NOW);
      return landed;
    });
    expect(await postApprovedReplies(SLUG, COMMAND, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(await gbpStore.activeGrant(SLUG, "reviews")).not.toBeNull();
    expect(gbp.writes).toEqual([]);
    const row = (await replies.get(SLUG, R1))!;
    expect([row.status, isClaimed(row)]).toEqual(["approved", false]);
  });

  it("a disconnect that lands during the last grant read posts nothing (another location keeps the grant)", async () => {
    const { gbpStore, replies, gbp, connection } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...ON, gbpStore, replies });
    const activeGrant = gbpStore.activeGrant.bind(gbpStore);
    vi.spyOn(gbpStore, "activeGrant").mockImplementation(async (slug, cls) => {
      const grant = await activeGrant(slug, cls);
      const row = await replies.get(SLUG, R1);
      if (row && isClaimed(row)) await gbpStore.revokeConnection(connection.id, NOW);
      return grant;
    });
    expect(await postApprovedReplies(SLUG, COMMAND, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(gbp.writes).toEqual([]);
    const row = (await replies.get(SLUG, R1))!;
    expect([row.status, isClaimed(row)]).toEqual(["approved", false]);
  });

  it("a failed Google write leaves the reply approved for the retry", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    gbp.failNext("unavailable");
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...PUB, gbpStore, replies, gbp })).toBe("post_failed");
    expect((await replies.get(SLUG, R1))!.status).toBe("approved");
    expect(await postApprovedReplies(SLUG, COMMAND, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "ran", posted: 1, failed: 0 });
    expect(gbp.writes).toHaveLength(1);
  });

  it("a post whose action_log row fails is never posted twice, and the operator is told", async () => {
    const { gbpStore, replies, gbp } = await drafted({ failLogAction: () => true });
    const alert = vi.fn();
    const text = (await replies.get(SLUG, R1))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...PUB, gbpStore, replies, gbp, alert })).toBe("posted");
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "published", actionLogId: null });
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ event: "review_reply.unrecorded_post", tenant: SLUG, review: R1 }));
    expect(JSON.stringify(alert.mock.calls)).not.toContain(text);
    await postApprovedReplies(SLUG, COMMAND, { ...PUB, gbpStore, replies, gbp, alert });
    expect(gbp.writes).toHaveLength(1);
  });
});

describe("the reviews consent toggle", () => {
  it("refuses a real grant while the wording is a draft", async () => {
    const { gbpStore, replies } = await connected({ grantReviews: false });
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, { ...ON, gbpStore, replies })).toBe("unavailable");
    expect(await gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
  });

  it("records the exact wording, needs the box, and is Command only", async () => {
    const { gbpStore, replies } = await connected({ grantReviews: false });
    const deps = { ...ON, gbpStore, replies, allowDraftCopy: true };
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: false }, deps)).toBe("consent_box");
    expect(await turnOnReplies(SLUG, { state: "active", tier: "growth" }, { userId: OWNER, checked: true }, deps)).toBe("unavailable");
    expect(await gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, deps)).toBe("consent_on");
    expect(await gbpStore.activeGrant(SLUG, "reviews")).toMatchObject({ class: "reviews", grantedBy: OWNER, evidence: REPLY_CONSENT_WORDING, method: "portal_toggle" });
  });

  it("site_reviews never stands in for reviews", async () => {
    const { gbpStore, replies } = await connected({ grantReviews: false });
    await gbpStore.grant({ tenantSlug: SLUG, class: "site_reviews", grantedBy: OWNER, grantedAt: NOW, method: "portal_toggle", evidence: "x" });
    expect((await ownerReplyView(SLUG, COMMAND, { ...ON, gbpStore, replies, allowDraftCopy: true })).kind).toBe("off");
  });
});

describe("compliance conditions on #69", () => {
  const PUB = { ...ON, publishEnabled: true } as const;

  it("C3: a health practice gets no view, no grant, no approval and no post (INV-12)", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const health = { ...PUB, gbpStore, replies, gbp, packOf: async () => "medical_dental", allowDraftCopy: true };
    expect(await ownerReplyView(SLUG, COMMAND, health)).toEqual({ kind: "health", consentOn: true });
    const text = (await replies.get(SLUG, R1))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, health)).toBe("unavailable");
    expect(await postApprovedReplies(SLUG, COMMAND, health)).toEqual({ status: "refused" });
    const fresh = await connected({ grantReviews: false });
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, { ...health, gbpStore: fresh.gbpStore, replies: fresh.replies })).toBe("unavailable");
    expect(gbp.writes).toEqual([]);
  });

  it("C4: a reply already on Google is never replaced; ours is retired", async () => {
    const { gbpStore, replies, gbp, connection } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...ON, gbpStore, replies });
    const cached = await gbpStore.reviews(connection.id);
    await gbpStore.replaceReviews(connection.id, cached.map((r) => (r.id === R1 ? { ...r, ownerReply: "Thanks, Dana. Mike here." } : r)));
    expect(await postApprovedReplies(SLUG, COMMAND, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "ran", posted: 0, failed: 1 });
    expect(gbp.writes).toEqual([]);
    expect((await replies.get(SLUG, R1))!).toMatchObject({ status: "rejected", approvedBy: null });
  });

  it("C4: approving against a review Google already answered says so and posts nothing", async () => {
    const { gbpStore, replies, gbp, connection } = await drafted();
    const cached = await gbpStore.reviews(connection.id);
    await gbpStore.replaceReviews(connection.id, cached.map((r) => (r.id === R2 ? { ...r, ownerReply: "Owner's own words." } : r)));
    const text = (await replies.get(SLUG, R2))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: R2, text, userId: OWNER }, { ...PUB, gbpStore, replies, gbp })).toBe("already_replied");
    expect(gbp.writes).toEqual([]);
  });

  it("C5: a downgraded owner still sees the off switch, and their approved replies do not post", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const text = (await replies.get(SLUG, R1))!.text;
    await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, { ...ON, gbpStore, replies });
    const growth = { state: "active", tier: "growth" } as const;
    expect(await ownerReplyView(SLUG, growth, { ...ON, gbpStore, replies })).toEqual({ kind: "unavailable", consentOn: true });
    expect(await postApprovedReplies(SLUG, growth, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "refused" });
    expect(await postApprovedReplies(SLUG, { state: "canceled", tier: "command" }, { ...PUB, gbpStore, replies, gbp })).toEqual({ status: "refused" });
    expect(gbp.writes).toEqual([]);
    expect(await turnOffReplies(SLUG, { ...ON, gbpStore, replies })).toBe("consent_off");
    expect(await ownerReplyView(SLUG, growth, { ...ON, gbpStore, replies })).toEqual({ kind: "unavailable", consentOn: false });
  });
});
