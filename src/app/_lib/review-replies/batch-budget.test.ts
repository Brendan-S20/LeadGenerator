import { describe, expect, it } from "vitest";
import { maxDuration as draftsMax } from "@/app/api/cron/review-drafts/route";
import { handleReviewDraftsCron } from "@/app/api/cron/review-drafts/handler";
import { maxDuration as postsMax } from "@/app/api/cron/review-posts/route";
import { handleReviewPostsCron } from "@/app/api/cron/review-posts/handler";
import { REVIEW_BATCH_BUDGET_MS, rotatedByDay } from "./batch-budget";
import { runReviewPostBatch, type ReviewPostBatchDeps } from "./post-batch";

/** Issue #695: the two daily review-reply batches end inside the route's limit and say what they left. */

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const DAY = 86_400_000;

function posts(slugs: string[], cost: number, extra: Partial<ReviewPostBatchDeps> = {}) {
  let t = 0;
  const seen: string[] = [];
  const deps: ReviewPostBatchDeps = {
    enabled: true,
    tenants: async () => slugs,
    subscription: async () => ({ state: "active", tier: "command" }),
    post: async (slug) => {
      seen.push(slug);
      t += cost;
      return { status: "ran", posted: 1, failed: 0 };
    },
    now: () => new Date(0),
    clock: () => t,
    ...extra,
  };
  return { deps, seen };
}

describe("review batch time budget", () => {
  it("leaves room inside both routes' maxDuration", () => {
    expect(draftsMax * 1000).toBeGreaterThan(REVIEW_BATCH_BUDGET_MS);
    expect(postsMax * 1000).toBeGreaterThan(REVIEW_BATCH_BUDGET_MS);
  });

  it("starts no tenant after the budget and counts the ones left", async () => {
    const { deps, seen } = posts(["a", "b", "c"], REVIEW_BATCH_BUDGET_MS);
    expect(await runReviewPostBatch(deps)).toEqual({ status: "ran", tenants: 3, posted: 1, refused: 0, failed: 0, deferred: 2 });
    expect(seen).toEqual(["a"]);
  });

  it("starts one tenant further on each day", async () => {
    const { deps, seen } = posts(["c", "a", "b"], REVIEW_BATCH_BUDGET_MS, { now: () => new Date(DAY) });
    await runReviewPostBatch(deps);
    expect(seen).toEqual(["b"]);
    expect(rotatedByDay(["c", "a", "b"], (s) => s, new Date(2 * DAY))).toEqual(["c", "a", "b"]);
    expect(rotatedByDay([], (s: string) => s, new Date(DAY))).toEqual([]);
  });

  it("counts a tenant cut short part way", async () => {
    const { deps } = posts(["a"], 0, { post: async () => ({ status: "ran", posted: 2, failed: 0, cutShort: true }) });
    expect(await runReviewPostBatch(deps)).toMatchObject({ posted: 2, deferred: 1 });
  });

  it("answers 500 when anything was left over, so ops hears", async () => {
    const drafts = await handleReviewDraftsCron(AUTH, { env: ENV, run: async () => ({ status: "ran", connections: 2, synced: 1, drafted: 0, refused: 0, failed: 0, deferred: 1, digestsSent: 0, digestsNotSent: 0 }) });
    const post = await handleReviewPostsCron(AUTH, { env: ENV, run: async () => ({ status: "ran", tenants: 2, posted: 1, refused: 0, failed: 0, deferred: 1 }) });
    expect([drafts.status, post.status]).toEqual([500, 500]);
    expect(await post.json()).toMatchObject({ deferred: 1 });
  });
});
