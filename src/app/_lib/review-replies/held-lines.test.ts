import { describe, expect, it } from "vitest";
import { draftNewReplies } from "./drafts";
import { approveReply, ownerReplyView, skipReply, turnOnReplies, type OwnerReplyDeps } from "./owner";
import { CLAIM_HOLD_MS } from "./post";
import { claimOf } from "./store";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, SLUG } from "./testing";

/**
 * Issue #69: which pending replies carry the "can't be confirmed" and
 * "turned off" lines, and which turn-on message shows.
 */

const R1 = `${SLUG}-r1`;
const R2 = `${SLUG}-r2`;
const ON = { enabled: true, now: () => NOW, packOf: async () => "trades_replacement" } as const;

async function drafted() {
  const env = await connected();
  await draftNewReplies(
    { connection: env.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: env.gbpStore, replies: env.replies, now: () => NOW },
  );
  const deps: { -readonly [K in keyof OwnerReplyDeps]: OwnerReplyDeps[K] } = { ...ON, gbpStore: env.gbpStore, replies: env.replies };
  const approve = async (reviewId: string) => approveReply(SLUG, COMMAND, { reviewId, text: (await env.replies.get(SLUG, reviewId))!.text, userId: OWNER }, deps);
  const held = async () => {
    const view = await ownerReplyView(SLUG, COMMAND, deps);
    if (view.kind !== "ready") throw new Error(view.kind);
    return Object.fromEntries(view.pending.map((i) => [i.reviewId, i.held ?? null]));
  };
  /** Off and on again, with the reviews kept as a live `site_reviews` grant keeps them. */
  const offAndOn = async () => {
    await env.gbpStore.revokeGrants(SLUG, ["reviews"], NOW);
    await env.gbpStore.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: OWNER, grantedAt: new Date(NOW.getTime() + 1000), method: "portal_toggle", evidence: "test" });
  };
  return { ...env, deps, approve, held, offAndOn };
}

const attempt = (connectionId: string, reviewId: string) => ({ reviewId, tenantSlug: SLUG, connectionId, grantId: "g", textHash: "h", attemptedAt: NOW.toISOString(), sentAt: NOW.toISOString() });

describe("held replies", () => {
  it("leaves a draft and a never sent approval as they were", async () => {
    const t = await drafted();
    expect(await t.approve(R1)).toBe("approved");
    expect(await t.held()).toEqual({ [R1]: null, [R2]: null });
  });

  it("marks a reply with a send on record as unconfirmed, ahead of a lapsed approval", async () => {
    const t = await drafted();
    await t.approve(R1);
    await t.replies.attempts.open(attempt(t.connection.id, R1));
    expect(await t.held()).toEqual({ [R1]: "unconfirmed", [R2]: null });
    await t.offAndOn();
    expect(await t.held()).toEqual({ [R1]: "unconfirmed", [R2]: null });
  });

  /** The approved row as a send in progress holds it. */
  const claim = async (t: Awaited<ReturnType<typeof drafted>>) => {
    const row = (await t.replies.get(SLUG, R1))!;
    expect(await t.replies.swap(row, claimOf(row, NOW))).toBe(true);
  };

  it("shows no line while a reply is being posted, with or without a send on record", async () => {
    const t = await drafted();
    await t.approve(R1);
    await claim(t);
    expect(await t.held()).toEqual({ [R1]: "silent", [R2]: null });
    await t.replies.attempts.open(attempt(t.connection.id, R1));
    expect(await t.held()).toEqual({ [R1]: "silent", [R2]: null });
  });

  it("shows no line for a send Google accepted that we have not recorded", async () => {
    const t = await drafted();
    await t.approve(R1);
    await t.replies.attempts.open(attempt(t.connection.id, R1));
    await t.replies.attempts.mark(SLUG, R1, { confirmedAt: NOW.toISOString() });
    expect(await t.held()).toEqual({ [R1]: "silent", [R2]: null });
    await t.offAndOn();
    expect(await t.held()).toEqual({ [R1]: "silent", [R2]: null });
  });

  it("shows the unconfirmed line once a send that was never confirmed is no longer being posted", async () => {
    const t = await drafted();
    await t.approve(R1);
    await claim(t);
    await t.replies.attempts.open(attempt(t.connection.id, R1));
    t.deps.now = () => new Date(NOW.getTime() + CLAIM_HOLD_MS + 1);
    expect(await t.held()).toEqual({ [R1]: "unconfirmed", [R2]: null });
  });

  it("marks only the reply approved before drafted replies were turned off, until the old approval is cleared", async () => {
    const t = await drafted();
    await t.approve(R1);
    await t.offAndOn();
    expect(await t.held()).toEqual({ [R1]: "lapsed", [R2]: null });
    expect(await skipReply(SLUG, COMMAND, { reviewId: R1, userId: OWNER }, t.deps)).toBe("skipped");
    expect(await t.held()).toEqual({ [R2]: null });
  });

  it("does not mark an approval cleared because the review changed", async () => {
    const t = await drafted();
    await t.approve(R1);
    const cached = await t.gbpStore.reviews(t.connection.id);
    await t.gbpStore.replaceReviews(t.connection.id, cached.map((r) => (r.id === R1 ? { ...r, comment: "Edited since." } : r)));
    expect(await t.held()).toEqual({ [R1]: null, [R2]: null });
  });
});

describe("the turn-on message", () => {
  const turnOn = async (grantEnded?: (slug: string) => Promise<boolean>) => {
    const env = await connected({ grantReviews: false });
    const deps = { ...ON, gbpStore: env.gbpStore, replies: env.replies, allowDraftCopy: true, ...(grantEnded ? { grantEnded } : {}) };
    const code = await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, deps);
    return { code, granted: (await env.gbpStore.activeGrant(SLUG, "reviews")) !== null };
  };

  it("is the usual one the first time and the longer one after a turn-off", async () => {
    expect(await turnOn()).toEqual({ code: "consent_on", granted: true });
    expect(await turnOn(async () => false)).toEqual({ code: "consent_on", granted: true });
    expect(await turnOn(async () => true)).toEqual({ code: "consent_on_again", granted: true });
  });

  it("still turns replies on when the earlier grants cannot be read", async () => {
    expect(await turnOn(async () => Promise.reject(new Error("down")))).toEqual({ code: "consent_on", granted: true });
  });

  it("does not ask when replies are already on", async () => {
    const env = await connected();
    const deps = { ...ON, gbpStore: env.gbpStore, replies: env.replies, allowDraftCopy: true, grantEnded: async () => true };
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, deps)).toBe("consent_on");
  });
});
