import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ReviewPostBatchOutcome } from "@/app/_lib/review-replies/post-batch";
import { defaultReviewPostsRouteDeps, handleReviewPostsCron } from "./handler";

/** Issue #69: the daily post of owner-approved review replies. Both flags are false in code, so production answers off. */

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const run = (o: ReviewPostBatchOutcome) => async () => o;

describe("review drafts handler", () => {
  it("refuses with the shared 404 without the right secret, before running anything", async () => {
    let ran = 0;
    const counting = async (): Promise<ReviewPostBatchOutcome> => { ran += 1; return { status: "off" }; };
    expect((await handleReviewPostsCron(null, { env: ENV, run: counting })).status).toBe(404);
    expect((await handleReviewPostsCron("Bearer wrong", { env: ENV, run: counting })).status).toBe(404);
    expect((await handleReviewPostsCron(AUTH, { env: {}, run: counting })).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("with production deps, answers off (GBP_ENABLED and REVIEW_REPLIES_LIVE are false in code)", async () => {
    const res = await handleReviewPostsCron(AUTH, { ...defaultReviewPostsRouteDeps(), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "off" });
  });

  it("answers counts only; a failed connection or a thrown run is a 500", async () => {
    expect((await handleReviewPostsCron(AUTH, { env: ENV, run: run({ status: "ran", tenants: 2, posted: 3, refused: 0, failed: 0, deferred: 0 }) })).status).toBe(200);
    expect((await handleReviewPostsCron(AUTH, { env: ENV, run: run({ status: "ran", tenants: 1, posted: 0, refused: 0, failed: 1, deferred: 0 }) })).status).toBe(500);
    const thrown = await handleReviewPostsCron(AUTH, { env: ENV, run: async () => { throw new Error("x"); } });
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("vercel.json schedules it once a day at 17 8 UTC, after the draft cron at 57 7, a minute no other cron uses, and the route wraps the handler in the cron alert", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entries = vercel.crons.filter((c) => c.path === "/api/cron/review-posts");
    expect(entries).toEqual([{ path: "/api/cron/review-posts", schedule: "17 8 * * *" }]);
    expect(vercel.crons.filter((c) => c.schedule === "17 8 * * *")).toHaveLength(1);
    const route = readFileSync(join(process.cwd(), "src/app/api/cron/review-posts/route.ts"), "utf8");
    expect(route).toContain('withCronAlert("/api/cron/review-posts"');
    expect(route).not.toMatch(/enabled|draftsEnabled|postApprovedReplies|poster|sender/);
  });

  it("the body never carries a slug, a review, a Google id or an address", async () => {
    const res = await handleReviewPostsCron(AUTH, { env: ENV, run: run({ status: "ran", tenants: 1, posted: 2, refused: 0, failed: 0, deferred: 0 }) });
    const text = await res.text();
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["deferred", "failed", "posted", "refused", "status", "tenants"]);
    expect(text).not.toMatch(/@|locations\/|accounts\/|[0-9a-f]{8}-|woodward/i);
  });
});
