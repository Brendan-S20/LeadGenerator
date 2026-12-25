import { tradesPack } from "./testing";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { connected, NOW, SLUG } from "@/app/_lib/review-replies/testing";
import { handleGbpReviewsCron } from "@/app/api/cron/gbp-reviews/handler";
import { maxDuration } from "@/app/api/cron/gbp-reviews/route";
import { liveProofFor } from "./live-proof";
import { defaultGrowthReviewSyncDeps, REVIEW_SYNC_BUDGET_MS, runGrowthReviewSync, type GrowthReviewSyncDeps } from "./review-refresh";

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

const nothing = { status: "ran", connections: 0, synced: 0, refused: 0, failed: 0, deferred: 0 };

describe("runGrowthReviewSync (#64, 64-C)", () => {
  it("fills the cache a connected Growth site reads, and writes nothing to Google", async () => {
    const { deps, gbpStore, connection, gbp } = await fakes();
    await gbpStore.replaceReviews(connection.id, []);
    const writes = gbp.writes.length;
    expect(await runGrowthReviewSync(deps)).toEqual({ status: "ran", connections: 1, synced: 1, refused: 0, failed: 0, deferred: 0 });
    expect((await liveProofFor(SLUG, "growth", { enabled: true, store: gbpStore, now: NOW, packOf: tradesPack }))?.reviews.length).toBeGreaterThan(0);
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
    expect(await res.json()).toEqual({ status: "ran", connections: 1, synced: 0, refused: 0, failed: 1, deferred: 0 });
  });

  it("starts no sync once the budget is spent, longest-unsynced first, and the route answers 500", async () => {
    const { deps, gbpStore, connection, gbp } = await fakes();
    const stale = { ...connection, id: "stale", ref: { ...connection.ref, locationId: "2" }, snapshotFetchedAt: new Date(NOW.getTime() - 86_400_000) };
    const never = { ...connection, id: "never", ref: { ...connection.ref, locationId: "3" }, snapshotFetchedAt: null };
    vi.spyOn(gbpStore, "connections").mockResolvedValue([{ ...connection, snapshotFetchedAt: NOW }, stale, never]);
    const read: string[] = [];
    let ms = 0;
    vi.spyOn(gbp, "listReviews").mockImplementation(async (ref) => {
      read.push(ref.locationId);
      ms += REVIEW_SYNC_BUDGET_MS / 2;
      throw new Error("slow, then down");
    });
    const env = { CRON_SECRET: "s".repeat(32) };
    const res = await handleGbpReviewsCron(`Bearer ${env.CRON_SECRET}`, { env, run: () => runGrowthReviewSync({ ...deps, clock: () => ms }) });
    expect(read).toEqual(["3", "2"]);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ...nothing, connections: 3, failed: 2, deferred: 1 });
    expect(maxDuration * 1000).toBeGreaterThan(REVIEW_SYNC_BUDGET_MS);
  });

  // #658: every profile named "bad-*" times out after 15 seconds, every time.
  async function timingOut(healthy: { id: string; syncedDaysAgo: number }[]) {
    const f = await fakes();
    const day = 86_400_000;
    // Dated from the run being made, so each healthy profile stays as far behind on every day.
    const rows = (at: number) => {
      const row = (id: string, syncedDaysAgo: number | null) => ({
        ...f.connection,
        id,
        ref: { ...f.connection.ref, locationId: id },
        grantedAt: new Date(at - 10 * day),
        snapshotFetchedAt: syncedDaysAgo === null ? null : new Date(at - syncedDaysAgo * day),
      });
      return [...Array.from({ length: 20 }, (_, i) => row(`bad-${String(i).padStart(2, "0")}`, null)), ...healthy.map((h) => row(h.id, h.syncedDaysAgo))];
    };
    const connections = vi.spyOn(f.gbpStore, "connections");
    let ms = 0;
    let read: string[] = [];
    vi.spyOn(f.gbp, "listReviews").mockImplementation(async (ref) => {
      read.push(ref.locationId);
      ms += ref.locationId.startsWith("bad-") ? 15_000 : 1_000;
      throw new Error("any answer: the test only asks who was read");
    });
    const run = async (daysLater: number) => {
      read = [];
      const at = NOW.getTime() + daysLater * day;
      connections.mockResolvedValue(rows(at));
      const outcome = await runGrowthReviewSync({ ...f.deps, clock: () => ms, now: () => new Date(at) });
      return { outcome, read };
    };
    return { run };
  }

  it("lets the others sync when many profiles always time out", async () => {
    const { run } = await timingOut([{ id: "ok-1", syncedDaysAgo: 1 }, { id: "ok-2", syncedDaysAgo: 1 }, { id: "ok-3", syncedDaysAgo: 0 }]);
    const { outcome, read } = await run(0);
    expect(read).toEqual(expect.arrayContaining(["ok-1", "ok-2", "ok-3"]));
    // The offenders still get the time nobody else needs, and each is counted once.
    expect(read.filter((id) => id.startsWith("bad-")).length).toBeGreaterThan(4);
    expect(outcome).toMatchObject({ connections: 23 });
  });

  it("reaches a healthy profile that fell behind the offenders within a full rotation", async () => {
    const { run } = await timingOut([{ id: "ok-late", syncedDaysAgo: 5 }, ...Array.from({ length: 200 }, (_, i) => ({ id: `ok-${i}`, syncedDaysAgo: 0 }))]);
    let reached = false;
    // The 200 take all the time after the overdue slice, so only the rotation can get to "ok-late". 21 are overdue.
    for (let d = 0; d < 21 && !reached; d++) reached = (await run(d)).read.includes("ok-late");
    expect(reached).toBe(true);
  });

  it("answers 500 when the only fault is work left over", async () => {
    const { deps, google } = await fakes();
    // The budget is spent by the time the first sync would start: nothing fails, one is left.
    let reads = 0;
    const env = { CRON_SECRET: "s".repeat(32) };
    const res = await handleGbpReviewsCron(`Bearer ${env.CRON_SECRET}`, { env, run: () => runGrowthReviewSync({ ...deps, clock: () => (reads++ === 0 ? 0 : REVIEW_SYNC_BUDGET_MS) }) });
    expect(await res.json()).toEqual({ ...nothing, connections: 1, deferred: 1 });
    expect(res.status).toBe(500);
    expect(google).not.toHaveBeenCalled();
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

describe("a connected customer with no business type", () => {
  it.each(["growth", "command"] as const)("on %s is reported to ops and counted, and the route answers 500", async (tier) => {
    const alerts: Record<string, string>[] = [];
    const { deps, google } = await fakes({ packOf: async () => null, subscription: async () => ({ state: "active", tier }), alert: (l) => void alerts.push(l) });
    expect(await runGrowthReviewSync(deps)).toEqual({ ...nothing, noType: 1 });
    expect(alerts).toEqual([{ event: "gbp.review_sync.no_business_type", tenant: SLUG }]);
    expect(google).not.toHaveBeenCalled();
    const env = { CRON_SECRET: "c".repeat(32) };
    const res = await handleGbpReviewsCron(`Bearer ${env.CRON_SECRET}`, { env, run: () => runGrowthReviewSync(deps) });
    expect(res.status).toBe(500);
  });
});
