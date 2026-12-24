import { describe, expect, it } from "vitest";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { postgresGrantOnce } from "./permission-on";
import { postgresGbpStore } from "./store-postgres";
import { purgeExpired } from "./sync";

/**
 * Migrations 0046, 0051, 0062 and 0089 (issues #64, #69) on a scratch cluster, through
 * the real adapter and PostgREST: the review cache write is one transaction
 * that refuses for a revoked connection and without a live `site_reviews`
 * grant (the condition on PR #161); a revoke drops the cached Content with
 * it; the purge removes exactly the expired rows; and no client role reads
 * any of it. 0073 (issue #474): one open invitation per location, so location
 * 2 connects beside location 1. Skips loudly without a cluster.
 */

const config = requireScratchOrAnnounceSkip("app/_lib/gbp/store.pg.test.ts");

const USER_A = "11111111-1111-4111-8111-111111111111";
// The real clock: 0001's reviews_cache_ttl CHECK compares fetched_at with the database's now().
const NOW = new Date();
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const review = (id: string, connectionId: string, fetchedAt: Date) => ({ id, connectionId, author: "Dana K.", rating: 5 as const, comment: `Review ${id}.`, createdAt: daysAgo(60), fetchedAt });
const SNAPSHOT = { newReviewUri: "https://g.page/r/CabcDEF123456/review", mapsUri: "https://maps.google.com/maps?cid=1", averageRating: 4.5, totalReviewCount: 4 };

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, org: string): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

describe.skipIf(!config)("scratch Postgres: the Business Profile store (0046, 0051, 0062)", () => {
  const stack = useScratchStack(config);

  async function connected(s: ScratchStack, slug: string, locationId: string) {
    const store = postgresGbpStore(pgHelpersOf(s.db)!);
    const invite = await store.saveInvite({ tenantSlug: slug, invitedBy: "owner:acct_owner", invitedAt: daysAgo(40) });
    await store.grant({ tenantSlug: slug, class: "site_reviews", grantedBy: "owner:acct_owner", grantedAt: daysAgo(40), method: "portal_toggle", evidence: "the words shown" });
    const ref = { accountId: "1234567890", locationId };
    const connection = await store.saveConnection({ tenantSlug: slug, ref, inviteId: invite.id, grantedAt: daysAgo(40) });
    await store.updateInvite(invite.id, { state: "accepted", ref, acceptedAt: daysAgo(40), updatedAt: daysAgo(40) });
    return { store, connection, invite };
  }

  it("round trip: an invitation, a grant, a connection with no token, a cache write and a read back", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org A'), ('Org B'); insert into auth.users (id) values ('${USER_A}'); insert into org_members (org_id, user_id, role) select id, '${USER_A}', 'owner' from organizations where name = 'Org A';`);
    await tenant(s, "alpha-plumbing", "Org A");
    const { store, connection, invite } = await connected(s, "alpha-plumbing", "9876543210");
    expect(await store.latestInvite("alpha-plumbing")).toMatchObject({ id: invite.id, state: "accepted", tenantSlug: "alpha-plumbing" });
    expect((await store.invites()).map((i) => i.tenantSlug)).toEqual(["alpha-plumbing"]);
    expect(await store.liveConnectionForLocation("9876543210")).toMatchObject({ id: connection.id, tenantSlug: "alpha-plumbing" });
    expect(await store.cacheReviews(connection.id, daysAgo(1), [review("r1", connection.id, daysAgo(1)), review("r2", connection.id, daysAgo(1))], SNAPSHOT)).toBe("cached");
    expect((await store.reviews(connection.id)).map((r) => r.id).sort()).toEqual(["r1", "r2"]);
    expect((await store.connections("alpha-plumbing"))[0]).toMatchObject({ snapshotFetchedAt: daysAgo(1), lastSyncedAt: daysAgo(1), averageRating: 4.5, totalReviewCount: 4, mapsUri: SNAPSHOT.mapsUri });
    const [raw] = await s.sql<{ refresh_token_enc: string | null; scope: string | null }>(`select refresh_token_enc, scope from gbp_connections where id = '${connection.id}'`);
    expect(raw).toEqual({ refresh_token_enc: null, scope: null });
  });

  it("turning a permission on: two submits at once make one grant, and the next turn-on a new one", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org On');`);
    await tenant(s, "oscar-plumbing", "Org On");
    const { store } = await connected(s, "oscar-plumbing", "4444444444");
    const once = postgresGrantOnce(pgHelpersOf(s.db)!);
    const count = async () => (await s.sql<{ n: number }>(`select count(*)::int as n from consent_grants g join tenants t on t.id = g.tenant_id where t.slug = 'oscar-plumbing' and g.class = 'site_reviews'`))[0]!.n;
    const row = (at: Date) => ({ tenantSlug: "oscar-plumbing", class: "site_reviews" as const, grantedBy: "owner:acct_owner", grantedAt: at, method: "portal_toggle" as const, evidence: "the words shown" });
    for (const [round, at] of [daysAgo(3), daysAgo(1)].entries()) {
      await store.revokeGrants("oscar-plumbing", ["site_reviews"], at);
      await Promise.all([once(row(at)), once(row(at)), once(row(at))]);
      expect(await count()).toBe(round + 2);
      expect(await store.activeGrant("oscar-plumbing", "site_reviews")).toMatchObject({ evidence: "the words shown", grantedBy: "owner:acct_owner" });
    }
  });

  it("the transactional condition: a revoked connection and a revoked grant are refused inside gbp_cache_reviews, and nothing lands", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org C');`);
    await tenant(s, "charlie-plumbing", "Org C");
    const { store, connection } = await connected(s, "charlie-plumbing", "2222222222");
    expect(await store.cacheReviews(connection.id, daysAgo(2), [review("c1", connection.id, daysAgo(2))], SNAPSHOT)).toBe("cached");

    await store.revokeGrants("charlie-plumbing", ["site_reviews"], daysAgo(1));
    expect(await store.cacheReviews(connection.id, daysAgo(1), [review("c2", connection.id, daysAgo(1))], SNAPSHOT)).toBe("no_consent");
    expect((await store.reviews(connection.id)).map((r) => r.id)).toEqual(["c1"]);
    expect((await store.connections("charlie-plumbing"))[0]).toMatchObject({ snapshotFetchedAt: daysAgo(2) });

    await store.revokeConnection(connection.id, daysAgo(1));
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections("charlie-plumbing"))[0]).toMatchObject({ revokedAt: daysAgo(1), snapshotFetchedAt: null, mapsUri: null, averageRating: null });
    await store.grant({ tenantSlug: "charlie-plumbing", class: "site_reviews", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "the words shown" });
    expect(await store.cacheReviews(connection.id, NOW, [review("c3", connection.id, NOW)], SNAPSHOT)).toBe("revoked");
    await store.replaceReviews(connection.id, [review("c4", connection.id, NOW)]);
    await store.markSynced(connection.id, NOW, SNAPSHOT);
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections("charlie-plumbing"))[0]).toMatchObject({ revokedAt: daysAgo(1), snapshotFetchedAt: null });
    // A repeat revoke keeps the first time.
    await store.revokeConnection(connection.id, NOW);
    expect((await store.connections("charlie-plumbing"))[0]).toMatchObject({ revokedAt: daysAgo(1) });
    expect(await store.cacheReviews("00000000-0000-4000-8000-000000000000", NOW, [], SNAPSHOT)).toBe("not_found");
  });

  it("clearSnapshot nulls the five snapshot columns and leaves the connection and its reviews", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org H');`);
    await tenant(s, "hotel-plumbing", "Org H");
    const { store, connection } = await connected(s, "hotel-plumbing", "8888888888");
    expect(await store.cacheReviews(connection.id, NOW, [review("h1", connection.id, NOW)], SNAPSHOT)).toBe("cached");
    await store.revokeGrants("hotel-plumbing", ["site_reviews"], NOW);
    await store.clearSnapshot(connection.id);
    expect((await store.connections("hotel-plumbing"))[0]).toMatchObject({ revokedAt: null, snapshotFetchedAt: null, newReviewUri: null, mapsUri: null, averageRating: null, totalReviewCount: null });
    expect((await store.reviews(connection.id)).map((r) => r.id)).toEqual(["h1"]);
  });

  it("the purge removes exactly the reviews fetched more than 29 days ago and nulls only the snapshots that old", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org D');`);
    await tenant(s, "delta-plumbing", "Org D");
    const { store, connection } = await connected(s, "delta-plumbing", "3333333333");
    // 0001's TTL check admits only rows under 30 days, so the oldest is 29.5 days.
    expect(await store.cacheReviews(connection.id, daysAgo(29.5), [review("d_old", connection.id, daysAgo(29.5))], SNAPSHOT)).toBe("cached");
    await s.sqlAs("service_role", `insert into reviews (id, tenant_id, connection_id, author, rating, comment, created_at_google, fetched_at) select 'd_fresh', tenant_id, id, 'Lee', 4, 'Fine.', now() - interval '60 days', '${daysAgo(1).toISOString()}' from gbp_connections where id = '${connection.id}';`);
    expect(await purgeExpired(store, NOW)).toBe(1);
    expect((await store.reviews(connection.id)).map((r) => r.id)).toEqual(["d_fresh"]);
    expect((await store.connections("delta-plumbing"))[0]).toMatchObject({ snapshotFetchedAt: null, mapsUri: null, revokedAt: null });
    expect(await purgeExpired(store, NOW)).toBe(0);
  });

  it("0073: location 2 is invited and accepted beside location 1, and each location still holds only one open invitation", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org E');`);
    await tenant(s, "echo-plumbing", "Org E");
    const { store, invite: first } = await connected(s, "echo-plumbing", "4444444444");
    expect(await rejects(() => store.saveInvite({ tenantSlug: "echo-plumbing", invitedBy: "owner:acct_owner", invitedAt: daysAgo(2) }))).toMatch(/conflict|duplicate|unique|exists/i);

    const second = await store.saveInvite({ tenantSlug: "echo-plumbing", invitedBy: "owner:acct_owner", invitedAt: daysAgo(2), locationPosition: 2 });
    const ref = { accountId: "1234567890", locationId: "5555555555" };
    await store.saveConnection({ tenantSlug: "echo-plumbing", ref, inviteId: second.id, grantedAt: daysAgo(1) });
    await store.updateInvite(second.id, { state: "accepted", ref, acceptedAt: daysAgo(1), updatedAt: daysAgo(1) });
    expect((await store.connections("echo-plumbing")).map((c) => c.ref.locationId).sort()).toEqual(["4444444444", "5555555555"]);
    expect(await store.latestInvite("echo-plumbing")).toMatchObject({ id: first.id, locationPosition: 1 });
    expect(await store.latestInvite("echo-plumbing", 2)).toMatchObject({ id: second.id, locationPosition: 2, state: "accepted" });

    await store.updateInvite(second.id, { state: "removed", removeRequestedAt: NOW, removedAt: NOW, updatedAt: NOW });
    expect(await store.latestInvite("echo-plumbing")).toMatchObject({ state: "accepted", removeRequestedAt: null });
    expect((await store.saveInvite({ tenantSlug: "echo-plumbing", invitedBy: "owner:acct_owner", invitedAt: NOW, locationPosition: 2 })).state).toBe("invited");
    expect(await rejects(() => store.saveInvite({ tenantSlug: "echo-plumbing", invitedBy: "owner:acct_owner", invitedAt: NOW, locationPosition: 6 }))).toMatch(/./);
  });

  it("0089: on the reply grant alone nothing from before it is stored, unless a reply row holds it, also when site_reviews goes mid-read", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org F');`);
    const tenantId = await tenant(s, "foxtrot-plumbing", "Org F");
    const { store, connection } = await connected(s, "foxtrot-plumbing", "6666666666");
    const granted = daysAgo(10);
    await store.grant({ tenantSlug: "foxtrot-plumbing", class: "reviews", grantedBy: "owner:acct_owner", grantedAt: granted, method: "portal_toggle", evidence: "the words shown" });
    const made = (id: string, createdAt: Date | null) => ({ ...review(id, connection.id, NOW), createdAt: createdAt as Date });
    const page = [made("f_old", daysAgo(20)), made("f_replied", daysAgo(20)), made("f_at_grant", granted), made("f_new", daysAgo(1))];
    const ids = async () => (await store.reviews(connection.id)).map((r) => r.id).sort();

    // With site_reviews live the whole page is stored.
    expect(await store.cacheReviews(connection.id, NOW, page, null)).toBe("cached");
    expect(await ids()).toEqual(["f_at_grant", "f_new", "f_old", "f_replied"]);
    await s.sqlAs("service_role", `insert into review_replies (review_id, tenant_id, connection_id, draft, status) values ('f_replied', '${tenantId}', '${connection.id}', 'Thank you kindly.', 'drafted');`);

    // A revoke of site_reviews that is still open when the write starts: the write waits for it, then filters.
    const revoke = s.sqlAs("postgres", `begin; update consent_grants set revoked_at = now() where tenant_id = '${tenantId}' and class = 'site_reviews' and revoked_at is null; select pg_sleep(3); commit;`);
    await new Promise((done) => setTimeout(done, 1_000));
    expect(await store.cacheReviews(connection.id, NOW, page, null)).toBe("cached");
    await revoke;
    // The cached pre-grant copies went; the replied one stayed with its draft.
    expect(await ids()).toEqual(["f_new", "f_replied"]);
    expect(await s.sql(`select review_id from review_replies where review_id = 'f_replied'`)).toHaveLength(1);

    // On then off again around a read: the next unfiltered page stores nothing older either.
    await store.grant({ tenantSlug: "foxtrot-plumbing", class: "site_reviews", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "the words shown" });
    await store.revokeGrants("foxtrot-plumbing", ["site_reviews"], NOW);
    expect(await store.cacheReviews(connection.id, NOW, page, null)).toBe("cached");
    expect(await ids()).toEqual(["f_new", "f_replied"]);

    // An undated review (the adapter never sends one, so the function is called directly).
    const rows = [{ id: "f_replied" }, { id: "f_undated" }, { id: "f_new", created_at_google: daysAgo(1).toISOString() }].map((r) => ({ author: "Lee", rating: 4, comment: "Fine.", ...r }));
    await s.sqlAs("service_role", `select public.gbp_cache_reviews('${connection.id}', now(), '${JSON.stringify(rows)}'::jsonb, null);`);
    expect(await ids()).toEqual(["f_new", "f_replied"]);
  });

  it("tenant isolation: neither anon nor an owner session reads or runs any of it", async () => {
    const s = stack();
    for (const role of ["authenticated", "anon"]) {
      for (const table of ["gbp_connections", "reviews", "gbp_manager_invites"]) {
        expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\nselect * from ${table};`))).toMatch(/permission denied/);
      }
      expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\nselect public.gbp_cache_reviews('00000000-0000-4000-8000-000000000000', now(), null, null);`))).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\nselect public.gbp_revoke_connection('00000000-0000-4000-8000-000000000000', now());`))).toMatch(/permission denied/);
    }
  });
});
