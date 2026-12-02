import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ReviewDraftBatchOutcome } from "./batch";
import { defaultReviewDraftsRouteDeps, handleReviewDraftsCron } from "./cron-handler";

/** Issue #69, dark and unscheduled: the review sync-then-draft batch handler. */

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
    expect((await handleReviewDraftsCron(AUTH, { env: ENV, run: run({ status: "ran", connections: 2, synced: 2, drafted: 3, refused: 0, failed: 0 }) })).status).toBe(200);
    expect((await handleReviewDraftsCron(AUTH, { env: ENV, run: run({ status: "ran", connections: 1, synced: 0, drafted: 0, refused: 0, failed: 1 }) })).status).toBe(500);
    const thrown = await handleReviewDraftsCron(AUTH, { env: ENV, run: async () => { throw new Error("x"); } });
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("is unscheduled: no route file and no vercel.json entry", () => {
    expect(existsSync(join(process.cwd(), "src/app/api/cron/review-drafts"))).toBe(false);
    expect(readFileSync(join(process.cwd(), "vercel.json"), "utf8")).not.toMatch(/review-drafts/);
  });
});
