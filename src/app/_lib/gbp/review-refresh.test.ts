import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { connected, NOW, SLUG } from "@/app/_lib/review-replies/testing";
import { handleGbpReviewsCron } from "@/app/api/cron/gbp-reviews/handler";
import { liveProofFor } from "./live-proof";
import { defaultGrowthReviewSyncDeps, runGrowthReviewSync, type GrowthReviewSyncDeps } from "./review-refresh";

async function fakes(over: Partial<GrowthReviewSyncDeps> = {}) {
  const { gbpStore, connection, gbp } = await connected();
  const store = vi.fn(() => gbpStore);
  const google = vi.fn(() => gbp);
  const deps: GrowthReviewSyncDeps = {
    enabled: true,
    store,
    subscription: async () => ({ state: "active", tier: "growth" }),
    packOf: async () => "trades_replacement",
    gbp: google,
    now: () => NOW,
    ...over,
  };
  return { deps, gbpStore, connection, gbp, store, google };
}

const nothing = { status: "ran", connections: 0, synced: 0, refused: 0, failed: 0 };

describe("runGrowthReviewSync (#64, 64-C)", () => {
  it("fills the cache a connected Growth site reads, and writes nothing to Google", async () => {
    const { deps, gbpStore, connection, gbp } = await fakes();
    await gbpStore.replaceReviews(connection.id, []);
    const writes = gbp.writes.length;
    expect(await runGrowthReviewSync(deps)).toEqual({ status: "ran", connections: 1, synced: 1, refused: 0, failed: 0 });
    expect((await liveProofFor(SLUG, "growth", { enabled: true, store: gbpStore, now: NOW }))?.reviews.length).toBeGreaterThan(0);
    expect(gbp.writes.length).toBe(writes);
  });

  it("with GBP_ENABLED off, answers off before a store or Google, in production deps too", async () => {
    const { deps, store, google } = await fakes({ enabled: undefined });
    expect(await runGrowthReviewSync(deps)).toEqual({ status: "off" });
    expect(await runGrowthReviewSync(defaultGrowthReviewSyncDeps())).toEqual({ status: "off" });
    expect(store).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });

  it.each([
    ["foundation", "active"],
    ["command", "active"],
    ["growth", "canceled"],
    ["growth", "none"],
  ] as const)("skips a %s %s tenant without building Google", async (tier, state) => {
    const { deps, google } = await fakes({ subscription: async () => ({ tier, state }) });
    expect(await runGrowthReviewSync(deps)).toEqual(nothing);
    expect(google).not.toHaveBeenCalled();
  });

  it("skips a health pack and a revoked connection", async () => {
    const health = await fakes({ packOf: async () => "medical_dental" });
    expect(await runGrowthReviewSync(health.deps)).toEqual(nothing);
    const revoked = await fakes();
    await revoked.gbpStore.revokeConnection(revoked.connection.id, NOW);
    expect(await runGrowthReviewSync(revoked.deps)).toEqual(nothing);
    expect(revoked.google).not.toHaveBeenCalled();
  });

  it("counts a failed plan read or Google call, and the route answers 500", async () => {
    const boom = async (): Promise<never> => {
      throw new Error("down");
    };
    const plan = await fakes({ subscription: boom });
    expect(await runGrowthReviewSync(plan.deps)).toEqual({ ...nothing, failed: 1 });
    const google = await fakes({
      gbp: () => {
        throw new Error("no credentials");
      },
    });
    const run = () => runGrowthReviewSync(google.deps);
    const env = { CRON_SECRET: "s".repeat(32) };
    const res = await handleGbpReviewsCron(`Bearer ${env.CRON_SECRET}`, { env, run });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "ran", connections: 1, synced: 0, refused: 0, failed: 1 });
  });

  it("the route refuses without the secret and never runs", async () => {
    const run = vi.fn(async () => ({ status: "off" }) as const);
    expect((await handleGbpReviewsCron(null, { env: {}, run })).status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it("is scheduled in vercel.json", () => {
    const { crons } = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string }[] };
    expect(crons.map((c) => c.path)).toContain("/api/cron/gbp-reviews");
  });
});
