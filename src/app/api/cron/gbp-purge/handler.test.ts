import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { memoryDriftItemStore, type DriftItemStore } from "@/app/_lib/gbp/drift";
import { DbError } from "@/lib/providers/db/errors";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { REVIEW_CACHE_DAYS } from "@/app/_lib/gbp/sync";
import { connectedManager, REF, SLUG } from "@/app/_lib/gbp/testing";
import { defaultGbpPurgeRouteDeps, handleGbpPurgeCron, runGbpPurge, type GbpPurgeRouteDeps } from "./handler";

/**
 * `GET /api/cron/gbp-purge` (issue #64, INV-6): the nightly Business Profile
 * Content purge behind CRON_SECRET. A status word and a count only. The store
 * is the memory one; the postgres one's `purgeBefore` is 0046's function,
 * proven in `store-postgres.test.ts` (the request) and `store.pg.test.ts`
 * (the rows).
 */

// Postgres mode with a `Db` that is not the adapter: the drift item store cannot be set up.
vi.mock("@/app/_lib/data-backend", async (original) => ({
  ...(await original<typeof import("@/app/_lib/data-backend")>()),
  selectDataBackend: () => "postgres",
  storeDb: () => ({}),
}));

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const NOW = new Date("2026-11-12T07:17:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

function deps(patch: Partial<GbpPurgeRouteDeps> = {}): GbpPurgeRouteDeps & { stores: number } {
  const make = patch.store ?? (() => null);
  const d = {
    env: ENV,
    backend: () => "postgres" as const,
    now: () => NOW,
    driftItems: (): DriftItemStore | null => null,
    ...patch,
    stores: 0,
    // Counts every build, whichever store the test gave.
    store: () => {
      d.stores += 1;
      return make();
    },
  };
  return d;
}

/** A connected tenant with reviews fetched at several ages, plus a second location whose snapshot is old. */
async function seeded(): Promise<{ store: GbpStore; fresh: string[]; connectionId: string; oldConnectionId: string }> {
  const { store, connection, gbp } = await connectedManager({ now: daysAgo(40) });
  const page = await gbp.listReviews(REF);
  const [r1, r2, r3, r4] = page.reviews;
  // A live cache the sync wrote: the newest fetch dates the snapshot.
  expect(
    await store.cacheReviews(
      connection.id,
      daysAgo(1),
      [
        { ...r1!, connectionId: connection.id, fetchedAt: daysAgo(1) },
        { ...r2!, connectionId: connection.id, fetchedAt: daysAgo(REVIEW_CACHE_DAYS) },
        { ...r3!, connectionId: connection.id, fetchedAt: daysAgo(REVIEW_CACHE_DAYS + 0.001) },
        { ...r4!, connectionId: connection.id, fetchedAt: daysAgo(35) },
      ],
      { newReviewUri: "https://g.page/r/CabcDEF123456/review", mapsUri: "https://maps.google.com/maps?cid=1", averageRating: 4.5, totalReviewCount: 4 },
    ),
  ).toBe("cached");
  // A second location of the same tenant, synced 31 days ago and never since.
  const old = await store.saveConnection({ tenantSlug: SLUG, ref: { accountId: REF.accountId, locationId: "1111111111" }, inviteId: connection.inviteId, grantedAt: daysAgo(40) });
  await store.markSynced(old.id, daysAgo(31), { newReviewUri: null, mapsUri: "https://maps.google.com/maps?cid=2", averageRating: 5, totalReviewCount: 1 });
  return { store, fresh: [r1!.id, r2!.id], connectionId: connection.id, oldConnectionId: old.id };
}

describe("gbp purge cron", () => {
  it("refuses without the bearer secret, or with CRON_SECRET unset, before building a store", async () => {
    const d = deps({ store: () => memoryGbpStore() });
    expect((await handleGbpPurgeCron(null, d)).status).toBe(404);
    expect((await handleGbpPurgeCron("Bearer wrong", d)).status).toBe(404);
    const unset = deps({ env: {}, store: () => memoryGbpStore() });
    expect((await handleGbpPurgeCron(AUTH, unset)).status).toBe(404);
    expect(unset.stores).toBe(0);
    expect(d.stores).toBe(0);
  });

  it("runs whatever GBP_ENABLED says (INV-6, compliance finding 1): with the flag off in code and nothing cached, it removes nothing and never reaches Google", async () => {
    const store = memoryGbpStore();
    const d = deps({ store: () => store });
    const res = await handleGbpPurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "purged", removed: 0, driftItems: 0, olderThanDays: REVIEW_CACHE_DAYS });
    expect(d.stores).toBe(1);
    expect(GBP_ENABLED).toBe(false);
    const handler = readFileSync(join(process.cwd(), "src/app/api/cron/gbp-purge/handler.ts"), "utf8");
    const code = handler
      .split("\n")
      .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
      .join("\n");
    expect(code).not.toMatch(/GBP_ENABLED|enabled/);
  });

  it("files mode is a 200 that deletes nothing", async () => {
    const d = deps({ backend: () => "files", store: () => memoryGbpStore() });
    const res = await handleGbpPurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "files_backend" });
    expect(d.stores).toBe(0);
  });

  it("removes exactly the reviews fetched more than 29 days ago and nulls only the snapshots that old", async () => {
    const { store, fresh, connectionId, oldConnectionId } = await seeded();
    const res = await handleGbpPurgeCron(AUTH, deps({ store: () => store }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "purged", removed: 2, driftItems: 0, olderThanDays: REVIEW_CACHE_DAYS });
    expect((await store.reviews(connectionId)).map((r) => r.id).sort()).toEqual(fresh.sort());
    const rows = await store.connections(SLUG);
    const live = rows.find((r) => r.id === connectionId)!;
    const old = rows.find((r) => r.id === oldConnectionId)!;
    expect(live).toMatchObject({ snapshotFetchedAt: daysAgo(1), mapsUri: "https://maps.google.com/maps?cid=1", averageRating: 4.5 });
    expect(old).toMatchObject({ snapshotFetchedAt: null, mapsUri: null, newReviewUri: null, averageRating: null, totalReviewCount: null, revokedAt: null });
    // A second run finds nothing more to remove.
    expect(await runGbpPurge(deps({ store: () => store }))).toEqual({ status: "purged", removed: 0, driftItems: 0, olderThanDays: REVIEW_CACHE_DAYS });
  });

  it("postgres mode with no store is a 500 no_store, and a purge that throws is a 500 failed, never a crash", async () => {
    const none = await handleGbpPurgeCron(AUTH, deps());
    expect(none.status).toBe(500);
    expect(await none.json()).toEqual({ status: "no_store" });
    const throwing: GbpStore = { ...memoryGbpStore(), purgeBefore: async () => Promise.reject(new Error("db away")) };
    const failed = await handleGbpPurgeCron(AUTH, deps({ store: () => throwing }));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ status: "failed" });
  });

  it("the body never carries a tenant, an id or a review", async () => {
    const { store } = await seeded();
    const text = await (await handleGbpPurgeCron(AUTH, deps({ store: () => store }))).text();
    expect(text).not.toMatch(new RegExp(SLUG));
    expect(text).not.toMatch(/r1|Dana|locations|[0-9a-f]{8}-/);
  });

  it("vercel.json schedules it once a day, and the route wraps the handler in the cron alert", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entry = vercel.crons.find((c) => c.path === "/api/cron/gbp-purge");
    expect(entry?.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
    const route = readFileSync(join(process.cwd(), "src/app/api/cron/gbp-purge/route.ts"), "utf8");
    expect(route).toContain('withCronAlert("/api/cron/gbp-purge"');
  });
});

describe("gbp purge cron: drift items (0075)", () => {
  const failing = (error: Error) => () => ({ ...memoryDriftItemStore(), purgeOpenedBefore: async () => Promise.reject(error) });
  const run = (driftItems: () => DriftItemStore | null) => runGbpPurge(deps({ store: () => memoryGbpStore(), driftItems }));

  it("deletes items older than the review cache limit, with the switches off", async () => {
    const items = memoryDriftItemStore();
    const item = (age: number) => items.open({ tenantSlug: SLUG, locationId: REF.locationId, planId: "a".repeat(64), changes: [], openedAt: daysAgo(age) });
    await item(REVIEW_CACHE_DAYS + 1);
    const kept = await item(REVIEW_CACHE_DAYS);
    const { store } = await connectedManager({ now: daysAgo(1) });
    expect(GBP_ENABLED).toBe(false);
    expect(await runGbpPurge(deps({ store: () => store, driftItems: () => items }))).toMatchObject({ status: "purged", driftItems: 1 });
    expect(items.all().map((i) => i.id)).toEqual([kept.id]);
  });

  it("a missing table is not a failure; any other error is", async () => {
    expect(await run(failing(new DbError("not_found", "no table", { code: "PGRST205" })))).toMatchObject({ status: "purged" });
    expect(await run(failing(new Error("down")))).toEqual({ status: "failed" });
  });
});

describe("gbp purge: one failure does not hide or skip another", () => {
  it("sweeps reply content when the drift purge fails, then reports failure", async () => {
    const sweepReplies = vi.fn(async () => ({ failed: 0 }) as never);
    const driftItems = (): DriftItemStore => ({
      ...memoryDriftItemStore(),
      purgeOpenedBefore: async () => {
        throw new Error("down");
      },
    });
    expect(await runGbpPurge(deps({ store: () => memoryGbpStore(), driftItems, sweepReplies }))).toEqual({ status: "failed" });
    expect(sweepReplies).toHaveBeenCalledTimes(1);
  });

  it("returns the drift item count", async () => {
    const driftItems = (): DriftItemStore => ({ ...memoryDriftItemStore(), purgeOpenedBefore: async () => 3 });
    expect(await runGbpPurge(deps({ store: () => memoryGbpStore(), driftItems }))).toMatchObject({ status: "purged", driftItems: 3 });
  });

  it("answers failed when the drift item store cannot be set up", async () => {
    const res = await handleGbpPurgeCron(AUTH, deps({ store: () => memoryGbpStore(), driftItems: defaultGbpPurgeRouteDeps().driftItems }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "failed" });
  });
});
