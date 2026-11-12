import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { REVIEW_CACHE_DAYS } from "@/app/_lib/gbp/sync";
import { connectedManager, REF, SLUG } from "@/app/_lib/gbp/testing";
import { handleGbpPurgeCron, runGbpPurge, type GbpPurgeRouteDeps } from "./handler";

/**
 * `GET /api/cron/gbp-purge` (issue #64, INV-6): the nightly Business Profile
 * Content purge behind CRON_SECRET. A status word and a count only. The store
 * is the memory one; the postgres one's `purgeBefore` is 0046's function,
 * proven in `store-postgres.test.ts` (the request) and `store.pg.test.ts`
 * (the rows).
 */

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
    const d = deps({ enabled: true, store: () => memoryGbpStore() });
    expect((await handleGbpPurgeCron(null, d)).status).toBe(404);
    expect((await handleGbpPurgeCron("Bearer wrong", d)).status).toBe(404);
    expect((await handleGbpPurgeCron(AUTH, deps({ enabled: true, env: {}, store: () => memoryGbpStore() }))).status).toBe(404);
    expect(d.stores).toBe(0);
  });

  it("refuses while GBP_ENABLED is false: 200 disabled, no store built, nothing purged", async () => {
    const { store } = await seeded();
    const d = deps({ store: () => store });
    const res = await handleGbpPurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "disabled" });
    expect(d.stores).toBe(0);
    expect(await store.reviews((await store.connections(SLUG))[0]!.id)).toHaveLength(4);
  });

  it("files mode is a 200 that deletes nothing", async () => {
    const d = deps({ enabled: true, backend: () => "files", store: () => memoryGbpStore() });
    const res = await handleGbpPurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "files_backend" });
    expect(d.stores).toBe(0);
  });

  it("removes exactly the reviews fetched more than 29 days ago and nulls only the snapshots that old", async () => {
    const { store, fresh, connectionId, oldConnectionId } = await seeded();
    const res = await handleGbpPurgeCron(AUTH, deps({ enabled: true, store: () => store }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "purged", removed: 2, olderThanDays: REVIEW_CACHE_DAYS });
    expect((await store.reviews(connectionId)).map((r) => r.id).sort()).toEqual(fresh.sort());
    const rows = await store.connections(SLUG);
    const live = rows.find((r) => r.id === connectionId)!;
    const old = rows.find((r) => r.id === oldConnectionId)!;
    expect(live).toMatchObject({ snapshotFetchedAt: daysAgo(1), mapsUri: "https://maps.google.com/maps?cid=1", averageRating: 4.5 });
    expect(old).toMatchObject({ snapshotFetchedAt: null, mapsUri: null, newReviewUri: null, averageRating: null, totalReviewCount: null, revokedAt: null });
    // A second run finds nothing more to remove.
    expect(await runGbpPurge(deps({ enabled: true, store: () => store }))).toEqual({ status: "purged", removed: 0, olderThanDays: REVIEW_CACHE_DAYS });
  });

  it("postgres mode with no store is a 500 no_store, and a purge that throws is a 500 failed, never a crash", async () => {
    const none = await handleGbpPurgeCron(AUTH, deps({ enabled: true }));
    expect(none.status).toBe(500);
    expect(await none.json()).toEqual({ status: "no_store" });
    const throwing: GbpStore = { ...memoryGbpStore(), purgeBefore: async () => Promise.reject(new Error("db away")) };
    const failed = await handleGbpPurgeCron(AUTH, deps({ enabled: true, store: () => throwing }));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ status: "failed" });
  });

  it("the body never carries a tenant, an id or a review", async () => {
    const { store } = await seeded();
    const text = await (await handleGbpPurgeCron(AUTH, deps({ enabled: true, store: () => store }))).text();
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
