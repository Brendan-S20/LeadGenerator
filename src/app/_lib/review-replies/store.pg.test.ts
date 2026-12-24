import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { postgresGbpStore } from "@/app/_lib/gbp/store-postgres";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { draftNewReplies } from "./drafts";
import { approveReply, editReply, postApprovedReplies, skipReply, type OwnerReplyDeps } from "./owner";
import { claimOf } from "./store";
import { postgresReviewRepliesStore } from "./store-postgres";
import { withdrawReplyContent } from "./withdraw";

/**
 * The postgres reply store (issue #69) on a throwaway local cluster, through
 * the real adapter and PostgREST: the rows the draft run and the owner's
 * actions write pass 0053's checks, a reply goes with its review, one tenant
 * cannot touch another's, and no client role reads the table. The harness
 * builds a fresh local database and refuses any Supabase host, so 0053 is
 * applied to nothing shared. Skips loudly without a cluster. The flags are
 * overridden here only; nothing reaches Google (the poster is a stub).
 */

const config = requireScratchOrAnnounceSkip("app/_lib/review-replies/store.pg.test.ts");

const NOW = new Date("2026-11-12T03:00:00.000Z");
const OWNER = "acct-owner-1";
const COMMAND = { state: "active", tier: "command" } as const;
const USER = "11111111-1111-4111-8111-111111111111";

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

describe.skipIf(!config)("scratch Postgres: the review reply store (0053)", () => {
  const stack = useScratchStack(config);

  async function connected(s: ScratchStack, slug: string, locationId: string) {
    // The reset between tests keeps organizations, so each call names its own.
    const org = `Org ${slug} ${randomUUID()}`;
    await s.sqlAs("postgres", `insert into organizations (name) values ('${org}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
    const helpers = pgHelpersOf(s.db)!;
    const gbpStore = postgresGbpStore(helpers);
    const invite = await gbpStore.saveInvite({ tenantSlug: slug, invitedBy: `owner:${OWNER}`, invitedAt: NOW });
    for (const cls of ["site_reviews", "reviews"] as const) {
      // Before the reviews below: only reviews posted after the grant are drafted.
      await gbpStore.grant({ tenantSlug: slug, class: cls, grantedBy: OWNER, grantedAt: new Date(NOW.getTime() - 60_000), method: "portal_toggle", evidence: "test" });
    }
    const ref = { accountId: "1234567890", locationId };
    const connection = await gbpStore.saveConnection({ tenantSlug: slug, ref, inviteId: invite.id, grantedAt: NOW });
    // 0001's TTL check is against the database's clock, so the cache is dated now.
    const fetchedAt = new Date();
    const review = (n: number) => ({ id: `${slug}-r${n}`, author: "Dana K.", rating: 5 as const, comment: "Fixed our water heater the same day.", createdAt: NOW, connectionId: connection.id, fetchedAt });
    expect(await gbpStore.cacheReviews(connection.id, fetchedAt, [review(1), review(2)], { newReviewUri: null, mapsUri: null, averageRating: 5, totalReviewCount: 2 })).toBe("cached");
    return { gbpStore, replies: postgresReviewRepliesStore(helpers), connection };
  }

  /** Google holding the review each of these tests caches, unchanged. */
  const getReview = async (_ref: unknown, id: string) => ({ id, author: "Dana K.", rating: 5 as const, comment: "Fixed our water heater the same day.", createdAt: NOW });

  const draft = (c: Awaited<ReturnType<typeof connected>>) =>
    draftNewReplies(
      { connection: c.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: "https://customerready.test/account#replies" },
      { enabled: true, gbpStore: c.gbpStore, replies: c.replies, now: () => NOW },
    );

  it("draft, edit, approve, post and skip all pass 0053's checks and read back as written", async () => {
    const c = await connected(stack(), "alpha-plumbing", "1000000001");
    expect(await draft(c)).toMatchObject({ status: "drafted", created: expect.arrayContaining(["alpha-plumbing-r1", "alpha-plumbing-r2"]) });
    expect(await draft(c)).toMatchObject({ status: "drafted", created: [] });

    const drafted = (await c.replies.get("alpha-plumbing", "alpha-plumbing-r1"))!;
    expect(drafted).toMatchObject({ status: "drafted", connectionId: c.connection.id, createdAt: NOW.toISOString(), approvedBy: null });
    expect(await c.replies.insertIfAbsent({ ...drafted, text: "Another draft." })).toBe(false);
    expect((await c.replies.get("alpha-plumbing", drafted.reviewId))!.text).toBe(drafted.text);

    const deps: OwnerReplyDeps = { enabled: true, publishEnabled: false, gbpStore: c.gbpStore, replies: c.replies, now: () => NOW, packOf: async () => "trades_replacement" };
    const act = { reviewId: drafted.reviewId, userId: OWNER };
    expect(await editReply("alpha-plumbing", COMMAND, { ...act, text: "Thank you for the kind words." }, deps)).toBe("saved");
    expect(await approveReply("alpha-plumbing", COMMAND, { ...act, text: "Thank you for the kind words." }, deps)).toBe("approved");
    expect(await c.replies.get("alpha-plumbing", drafted.reviewId)).toMatchObject({ status: "approved", ownerEdited: true, approvedBy: OWNER, approvedAt: NOW.toISOString(), approvedTextHash: expect.stringMatching(/^[0-9a-f]{64}$/) });

    // An edit after approval takes the approval back; approving again posts to the stub.
    expect(await editReply("alpha-plumbing", COMMAND, { ...act, text: "Thank you for taking the time." }, deps)).toBe("saved");
    expect(await c.replies.get("alpha-plumbing", drafted.reviewId)).toMatchObject({ status: "drafted", approvedBy: null, approvedAt: null, approvedTextHash: null });
    const posting = { ...deps, publishEnabled: true, gbp: { getReview, replyToReview: async () => undefined } };
    expect(await approveReply("alpha-plumbing", COMMAND, { ...act, text: "Thank you for taking the time." }, posting)).toBe("posted");
    const published = (await c.replies.get("alpha-plumbing", drafted.reviewId))!;
    expect(published).toMatchObject({ status: "published", publishedAt: NOW.toISOString(), approvedBy: OWNER });
    expect(published.actionLogId).not.toBeNull();

    expect(await skipReply("alpha-plumbing", COMMAND, { reviewId: "alpha-plumbing-r2", userId: OWNER }, deps)).toBe("skipped");
    expect((await c.replies.list("alpha-plumbing")).map((r) => r.status).sort()).toEqual(["published", "rejected"]);
  });

  it("one tenant cannot read, save or attach to another's, and a reply goes with its review", async () => {
    const s = stack();
    const a = await connected(s, "alpha-plumbing", "1000000001");
    const b = await connected(s, "bravo-plumbing", "1000000002");
    await draft(a);
    const row = (await a.replies.get("alpha-plumbing", "alpha-plumbing-r1"))!;
    expect(await b.replies.get("bravo-plumbing", row.reviewId)).toBeNull();
    expect(await b.replies.list("bravo-plumbing")).toEqual([]);
    expect(await b.replies.swap({ ...row, tenantSlug: "bravo-plumbing" }, { ...row, tenantSlug: "bravo-plumbing" })).toBe(false);
    // Bravo's review against Alpha's connection: the composite foreign key refuses.
    expect(await rejects(() => a.replies.insertIfAbsent({ ...row, reviewId: "bravo-plumbing-r1", tenantSlug: "bravo-plumbing" }))).toMatch(/constraint/);
    // Approved with no approval, and a published time on a draft.
    expect(await rejects(() => a.replies.swap(row, { ...row, status: "approved" }))).toMatch(/constraint/);
    expect(await rejects(() => a.replies.swap(row, { ...row, publishedAt: NOW.toISOString() }))).toMatch(/constraint/);

    await s.sqlAs("service_role", `delete from reviews where id = '${row.reviewId}';`);
    expect(await a.replies.get("alpha-plumbing", row.reviewId)).toBeNull();
    expect(await a.replies.swap(row, row)).toBe(false);
    expect(await a.replies.list("alpha-plumbing")).toHaveLength(1);
  });

  it("an edit the table refuses keeps the approval, one of two approvals posts, and a stale version never claims", async () => {
    const c = await connected(stack(), "alpha-plumbing", "1000000001");
    await draft(c);
    const deps: OwnerReplyDeps = { enabled: true, publishEnabled: false, gbpStore: c.gbpStore, replies: c.replies, now: () => NOW, packOf: async () => "trades_replacement" };
    const act = { reviewId: "alpha-plumbing-r1", userId: OWNER };
    const text = "Thank you for the kind words.";
    expect(await approveReply("alpha-plumbing", COMMAND, { ...act, text }, deps)).toBe("approved");
    const approved = (await c.replies.get("alpha-plumbing", act.reviewId))!;
    for (const bad of ["     ", "k", "\u{1F44D}", "a".repeat(1001), "Thank you\u0000."]) {
      expect(await editReply("alpha-plumbing", COMMAND, { ...act, text: bad }, deps)).toBe("edit_refused_approved");
      // The store itself refuses it too, as the memory store does.
      expect(await rejects(() => c.replies.swap(approved, { ...approved, text: bad }))).toBeTruthy();
    }
    expect(await c.replies.get("alpha-plumbing", act.reviewId)).toEqual(approved);

    // Two writers of the same version on the real database: one wins.
    const claims = await Promise.all([1, 2].map((ms) => c.replies.swap(approved, claimOf(approved, new Date(NOW.getTime() + ms)))));
    expect(claims.sort()).toEqual([false, true]);

    let calls = 0;
    const posting: OwnerReplyDeps = { ...deps, publishEnabled: true, gbp: { getReview, replyToReview: async () => void (calls += 1) } };
    const other = { reviewId: "alpha-plumbing-r2", userId: OWNER, text };
    const results = await Promise.all([1, 2].map(() => approveReply("alpha-plumbing", COMMAND, other, posting)));
    expect(calls).toBe(1);
    expect(results.filter((r) => r === "posted")).toHaveLength(1);
  });

  it.each(["edit", "skip", "retry"] as const)("a stale approval version cannot claim after %s", async (kind) => {
    const c = await connected(stack(), "alpha-plumbing", "1000000001");
    await draft(c);
    const deps: OwnerReplyDeps = { enabled: true, publishEnabled: false, gbpStore: c.gbpStore, replies: c.replies, now: () => NOW, packOf: async () => "trades_replacement" };
    const act = { reviewId: "alpha-plumbing-r1", userId: OWNER };
    expect(await approveReply("alpha-plumbing", COMMAND, { ...act, text: "Thank you for the kind words." }, deps)).toBe("approved");
    const stale = (await c.replies.get("alpha-plumbing", act.reviewId))!;
    if (kind === "edit") expect(await editReply("alpha-plumbing", COMMAND, { ...act, text: "Other words." }, deps)).toBe("saved");
    if (kind === "skip") expect(await skipReply("alpha-plumbing", COMMAND, act, deps)).toBe("skipped");
    if (kind === "retry") {
      const failing: OwnerReplyDeps = { ...deps, publishEnabled: true, gbp: { getReview, replyToReview: async () => Promise.reject(new Error("unavailable")) } };
      expect(await postApprovedReplies("alpha-plumbing", COMMAND, failing)).toEqual({ status: "ran", posted: 0, failed: 1 });
    }
    expect(await c.replies.swap(stale, claimOf(stale, NOW))).toBe(false);
  });

  it("turning replies off with no site_reviews grant deletes the cached reviews, and their drafts go with them", async () => {
    const c = await connected(stack(), "alpha-plumbing", "1000000001");
    await draft(c);
    await c.gbpStore.revokeGrants("alpha-plumbing", ["site_reviews"], NOW);
    expect(await withdrawReplyContent("alpha-plumbing", { gbpStore: c.gbpStore, replies: c.replies, now: () => NOW })).toEqual({ status: "deleted", removed: 2, held: 0 });
    expect(await c.gbpStore.reviews(c.connection.id)).toEqual([]);
    expect(await c.replies.list("alpha-plumbing")).toEqual([]);
  });

  it("neither anon nor an owner session reads review_replies", async () => {
    for (const role of ["authenticated", "anon"]) {
      expect(await rejects(() => stack().sqlAs(role, `set request.jwt.claim.sub = '${USER}';\nselect * from review_replies;`))).toMatch(/permission denied/);
    }
  });
});
