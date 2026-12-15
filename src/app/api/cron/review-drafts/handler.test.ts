import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ReviewDraftBatchOutcome } from "@/app/_lib/review-replies/batch";
import { defaultReviewDraftsRouteDeps, handleReviewDraftsCron } from "./handler";

/** Issue #69: the daily review sync-then-draft cron. Both flags are false in code, so production answers off. */

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const run = (o: ReviewDraftBatchOutcome) => async () => o;

describe("review drafts handler", () => {
  it("refuses with the shared 404 without the right secret, before running anything", async () => {
    let ran = 0;
    const counting = async (): Promise<ReviewDraftBatchOutcome> => { ran += 1; return { status: "off" }; };
    expect((await handleReviewDraftsCron(null, { env: ENV, run: counting })).status).toBe(404);
    expect((await handleReviewDraftsCron("Bearer wrong", { env: ENV, run: counting })).status).toBe(404);
    expect((await handleReviewDraftsCron(AUTH, { env: {}, run: counting })).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("with production deps, answers off (GBP_ENABLED is false in code)", async () => {
    const res = await handleReviewDraftsCron(AUTH, { ...defaultReviewDraftsRouteDeps(), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "off" });
  });

  it("answers counts only; a failed connection or a thrown run is a 500", async () => {
    expect((await handleReviewDraftsCron(AUTH, { env: ENV, run: run({ status: "ran", connections: 2, synced: 2, drafted: 3, refused: 0, failed: 0, deferred: 0, digestsSent: 0, digestsNotSent: 0 }) })).status).toBe(200);
    expect((await handleReviewDraftsCron(AUTH, { env: ENV, run: run({ status: "ran", connections: 1, synced: 0, drafted: 0, refused: 0, failed: 1, deferred: 0, digestsSent: 0, digestsNotSent: 0 }) })).status).toBe(500);
    const thrown = await handleReviewDraftsCron(AUTH, { env: ENV, run: async () => { throw new Error("x"); } });
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("vercel.json schedules it once a day at 57 7 UTC, a minute no other cron uses, and the route wraps the handler in the cron alert", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entries = vercel.crons.filter((c) => c.path === "/api/cron/review-drafts");
    expect(entries).toEqual([{ path: "/api/cron/review-drafts", schedule: "57 7 * * *" }]);
    expect(vercel.crons.filter((c) => c.schedule === "57 7 * * *")).toHaveLength(1);
    const route = readFileSync(join(process.cwd(), "src/app/api/cron/review-drafts/route.ts"), "utf8");
    expect(route).toContain('withCronAlert("/api/cron/review-drafts"');
    expect(route).not.toMatch(/enabled|draftsEnabled|postApprovedReplies|poster|sender/);
  });

  it("the body never carries a slug, a review, a Google id or an address", async () => {
    const res = await handleReviewDraftsCron(AUTH, { env: ENV, run: run({ status: "ran", connections: 1, synced: 1, drafted: 2, refused: 0, failed: 0, deferred: 0, digestsSent: 0, digestsNotSent: 0 }) });
    const text = await res.text();
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["connections", "deferred", "digestsNotSent", "digestsSent", "drafted", "failed", "refused", "status", "synced"]);
    expect(text).not.toMatch(/@|locations\/|accounts\/|[0-9a-f]{8}-|woodward/i);
  });
});
