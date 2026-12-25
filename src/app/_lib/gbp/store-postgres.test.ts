import { describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/providers/db/client";
import { DbError } from "@/lib/providers/db/errors";
import { fakeDb } from "@/lib/providers/db/fake";
import { pgHelpersOf, postgresDb } from "@/lib/providers/db/postgres";
import { recordInviteSent } from "./manager";
import { postgresGbpStore, GBP_CACHE_REVIEWS_RPC, GBP_REVOKE_CONNECTION_RPC, PURGE_GBP_CONTENT_RPC } from "./store-postgres";
import { syncReviews } from "./sync";
import { LOCATION, REF, SLUG, reviewPage } from "./testing";
import { fakeGbpProvider } from "@/lib/providers/gbp";

/**
 * Issue #64: the postgres Business Profile store against a scripted
 * PostgREST, the way every other adapter's request shapes are proven. The
 * real tables are 0046's and 0051's (applied) and the two functions 0062's
 * (applied since); `store.pg.test.ts` proves them on a scratch cluster. No
 * request leaves the process, and nothing here reaches Google.
 */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INVITE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONNECTION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const GRANT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NOW = new Date("2026-11-12T03:00:00.000Z");

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response) {
  const requests: Req[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 2 });
  const db = postgresDb({ client, logger: () => undefined });
  const helpers = pgHelpersOf(db);
  if (!helpers) throw new Error("the adapter registers its helpers");
  return { store: postgresGbpStore(helpers), requests };
}

const tenantLookup = (req: Req): Response | null => (req.table === "tenants" && req.method === "GET" && req.params.get("select") === "id" ? json([{ id: TENANT_ID }]) : null);

const inviteRow = (patch: Record<string, unknown> = {}) => ({
  id: INVITE_ID,
  state: "invited",
  invited_by: "owner:acct_owner",
  invited_at: "2026-11-12T03:00:00+00:00",
  google_invitation: null,
  account_id: null,
  location_id: null,
  accepted_at: null,
  declined_at: null,
  decline_reason: null,
  remove_requested_at: null,
  removed_at: null,
  last_failure: null,
  last_failure_at: null,
  last_failure_kind: null,
  updated_at: "2026-11-12T03:00:00+00:00",
  ...patch,
});

const connectionRow = (patch: Record<string, unknown> = {}) => ({
  id: CONNECTION_ID,
  account_id: REF.accountId,
  location_id: REF.locationId,
  invite_id: INVITE_ID,
  granted_at: "2026-11-12T03:00:00+00:00",
  revoked_at: null,
  last_synced_at: null,
  snapshot_fetched_at: null,
  new_review_uri: null,
  maps_uri: null,
  average_rating: null,
  total_review_count: null,
  ...patch,
});

describe("postgresGbpStore: invitations (0051)", () => {
  it("pgHelpersOf answers null for a Db that is not the adapter, so the app store is null there", () => {
    expect(pgHelpersOf(fakeDb())).toBeNull();
  });

  it("saveInvite inserts one invited row by tenant id, ids and dates only, and reads it back with the slug", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(inviteRow()));
    const saved = await h.store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", invitedAt: NOW });
    const [, insert] = h.requests;
    expect(insert).toMatchObject({ method: "POST", table: "gbp_manager_invites", body: { tenant_id: TENANT_ID, state: "invited", invited_by: "owner:acct_owner", invited_at: NOW.toISOString() } });
    expect(Object.keys(insert!.body as object).sort()).toEqual(["invited_at", "invited_by", "state", "tenant_id", "updated_at"]);
    expect(saved).toMatchObject({ id: INVITE_ID, tenantSlug: SLUG, state: "invited", ref: null, invitedAt: NOW, updatedAt: NOW });
  });

  it("latestInvite reads the location's newest row; an unknown slug reads null without a second request", async () => {
    // A row without location_position is what a database before 0073 returns: location 1's.
    const h = harness((req) => tenantLookup(req) ?? json([inviteRow({ state: "accepted", account_id: REF.accountId, location_id: REF.locationId, accepted_at: "2026-11-12T04:00:00+00:00" })]));
    const row = await h.store.latestInvite(SLUG);
    expect(row).toMatchObject({ state: "accepted", ref: { accountId: REF.accountId, locationId: REF.locationId }, acceptedAt: new Date("2026-11-12T04:00:00.000Z") });
    const read = h.requests[1]!;
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("order")).toContain("invited_at.desc");
    // Nothing in the query names 0073's column, so disconnect reads before it is applied.
    expect(read.params.get("select")).toBe("*");
    expect(read.params.get("location_position")).toBeNull();
    expect(row!.locationPosition).toBe(1);
    expect(await h.store.latestInvite(SLUG, 2)).toBeNull();
    const none = harness((req) => (req.table === "tenants" ? json([]) : json(null, 500)));
    expect(await none.store.latestInvite("nobody")).toBeNull();
    expect(none.requests).toHaveLength(1);
  });

  it("saveInvite names location_position only past location 1, and rows read back by location (0073)", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(req.method === "POST" ? inviteRow({ location_position: 2 }) : [inviteRow({ location_position: 2 }), inviteRow({ id: CONNECTION_ID, location_position: 1, state: "removed" })]));
    expect((await h.store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", invitedAt: NOW, locationPosition: 2 })).locationPosition).toBe(2);
    expect(h.requests[1]!.body).toMatchObject({ location_position: 2 });
    expect((await h.store.tenantInvites(SLUG)).map((i) => i.locationPosition)).toEqual([2, 1]);
    expect(await h.store.latestInvite(SLUG, 1)).toMatchObject({ id: CONNECTION_ID, state: "removed" });
  });

  it("invites reads every row newest first with the tenant's slug embedded", async () => {
    const h = harness(() => json([{ ...inviteRow(), tenants: { slug: SLUG } }, { ...inviteRow({ id: "e".repeat(8) + "-eeee-4eee-8eee-eeeeeeeeeeee", state: "declined", declined_at: "2026-11-11T03:00:00+00:00", decline_reason: "no_owner" }), tenants: [{ slug: "other-tenant" }] }]));
    const rows = await h.store.invites();
    expect(rows.map((r) => [r.tenantSlug, r.state, r.declineReason])).toEqual([
      [SLUG, "invited", null],
      ["other-tenant", "declined", "no_owner"],
    ]);
    expect(h.requests[0]!.params.get("select")).toContain("tenants!inner(slug)");
    expect(h.requests[0]!.params.get("order")).toContain("invited_at.desc");
  });

  it("updateInvite patches by id in the file's column names, ref as the two id columns, and an unknown id is not_found", async () => {
    const h = harness((req) => json({ ...inviteRow({ state: "accepted", account_id: REF.accountId, location_id: REF.locationId, accepted_at: "2026-11-12T03:00:00+00:00" }), tenants: { slug: SLUG } }));
    const updated = await h.store.updateInvite(INVITE_ID, { state: "accepted", ref: REF, acceptedAt: NOW, lastFailure: null, lastFailureAt: null, lastFailureKind: null, updatedAt: NOW });
    const [patch] = h.requests;
    expect(patch).toMatchObject({ method: "PATCH", table: "gbp_manager_invites" });
    expect(patch!.params.get("id")).toBe(`eq.${INVITE_ID}`);
    expect(patch!.body).toEqual({ state: "accepted", account_id: REF.accountId, location_id: REF.locationId, accepted_at: NOW.toISOString(), last_failure: null, last_failure_at: null, last_failure_kind: null, updated_at: NOW.toISOString() });
    expect(updated).toMatchObject({ tenantSlug: SLUG, state: "accepted", ref: REF });
    const missing = harness(() => json(null));
    const err = await missing.store.updateInvite(INVITE_ID, { state: "removed" }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).kind).toBe("not_found");
  });
});

describe("postgresGbpStore: invitations past the row cap", () => {
  it("invites reads every row", async () => {
    const all = Array.from({ length: 1001 }, (_, i) => ({ ...inviteRow({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }), tenants: { slug: SLUG } }));
    const h = harness((req) => json(all.slice(Number(req.params.get("offset") ?? 0), Number(req.params.get("offset") ?? 0) + 1000)));
    expect(await h.store.invites()).toHaveLength(1001);
  });
});

describe("postgresGbpStore: connections (0046, 0051)", () => {
  it("saveConnection inserts the location, the invitation and the grant time, never a token column; a token in the row is refused before any request", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(connectionRow()));
    const saved = await h.store.saveConnection({ tenantSlug: SLUG, ref: REF, inviteId: INVITE_ID, grantedAt: NOW });
    const [, insert] = h.requests;
    expect(insert).toMatchObject({ method: "POST", table: "gbp_connections" });
    expect(Object.keys(insert!.body as object).sort()).toEqual(["account_id", "granted_at", "invite_id", "location_id", "tenant_id"]);
    expect(JSON.stringify(insert!.body)).not.toMatch(/token|scope/);
    expect(saved).toMatchObject({ id: CONNECTION_ID, tenantSlug: SLUG, ref: REF, inviteId: INVITE_ID, revokedAt: null, snapshotFetchedAt: null, averageRating: null });

    const refusing = harness(() => json(null, 500));
    await expect(refusing.store.saveConnection({ tenantSlug: SLUG, ref: REF, inviteId: INVITE_ID, grantedAt: NOW, refreshTokenEnc: new Uint8Array(4) } as never)).rejects.toThrow(/never stores a token/);
    expect(refusing.requests).toHaveLength(0);
  });

  it("connections reads by tenant id; liveConnectionForLocation reads one unrevoked row by location across tenants, slug embedded", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([connectionRow({ average_rating: "4.50", total_review_count: 4, snapshot_fetched_at: "2026-11-12T03:00:00+00:00", maps_uri: "https://maps.google.com/?cid=1" })]));
    const rows = await h.store.connections(SLUG);
    expect(rows[0]).toMatchObject({ tenantSlug: SLUG, averageRating: 4.5, totalReviewCount: 4, snapshotFetchedAt: NOW });
    expect(h.requests[1]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);

    const live = harness(() => json({ ...connectionRow(), tenants: { slug: "other-tenant" } }));
    expect(await live.store.liveConnectionForLocation(REF.locationId)).toMatchObject({ tenantSlug: "other-tenant", id: CONNECTION_ID });
    const read = live.requests[0]!;
    expect(read.params.get("location_id")).toBe(`eq.${REF.locationId}`);
    expect(read.params.get("revoked_at")).toBe("is.null");
    expect(read.params.get("select")).toContain("tenants!inner(slug)");
  });
});

describe("postgresGbpStore: the cache write is one transaction (0062, the condition on PR #161)", () => {
  const review = { ...reviewPage().reviews[0]!, connectionId: CONNECTION_ID, fetchedAt: NOW };
  const snapshot = { newReviewUri: "https://g.page/r/CabcDEF123456/review", mapsUri: "https://maps.google.com/?cid=1", averageRating: 4.5, totalReviewCount: 4 };

  it("cacheReviews is one POST to gbp_cache_reviews carrying the connection, the fetch time, the 0046 review columns and the snapshot, and reads the function's answer", async () => {
    const h = harness((req) => (req.table === `rpc/${GBP_CACHE_REVIEWS_RPC}` ? json("cached") : json(null, 404)));
    expect(await h.store.cacheReviews(CONNECTION_ID, NOW, [review], snapshot)).toBe("cached");
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]).toMatchObject({ method: "POST", table: `rpc/${GBP_CACHE_REVIEWS_RPC}` });
    expect(h.requests[0]!.body).toEqual({
      p_connection_id: CONNECTION_ID,
      p_fetched_at: NOW.toISOString(),
      p_reviews: [{ id: "r1", author: "Dana K.", rating: 5, comment: "Fixed our water heater the same day.", created_at_google: "2026-11-01T15:00:00.000Z", owner_reply: "Thanks, Dana." }],
      p_snapshot: { new_review_uri: snapshot.newReviewUri, maps_uri: snapshot.mapsUri, average_rating: 4.5, total_review_count: 4 },
    });
  });

  it("every refusal the function returns comes back as is, and an answer outside 0062's four is malformed", async () => {
    for (const answer of ["revoked", "no_consent", "not_found"] as const) {
      const h = harness(() => json(answer));
      expect(await h.store.cacheReviews(CONNECTION_ID, NOW, [review], snapshot)).toBe(answer);
    }
    const odd = harness(() => json("ok"));
    const err = await odd.store.cacheReviews(CONNECTION_ID, NOW, [review], snapshot).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).kind).toBe("malformed_response");
  });

  it("replaceReviews and markSynced go through the same guarded function, each with the other half null", async () => {
    const h = harness(() => json("cached"));
    await h.store.replaceReviews(CONNECTION_ID, [review]);
    await h.store.markSynced(CONNECTION_ID, NOW, snapshot);
    expect(h.requests.map((r) => r.table)).toEqual([`rpc/${GBP_CACHE_REVIEWS_RPC}`, `rpc/${GBP_CACHE_REVIEWS_RPC}`]);
    expect(h.requests[0]!.body).toMatchObject({ p_connection_id: CONNECTION_ID, p_fetched_at: NOW.toISOString(), p_snapshot: null });
    expect((h.requests[0]!.body as { p_reviews: unknown[] }).p_reviews).toHaveLength(1);
    expect(h.requests[1]!.body).toMatchObject({ p_connection_id: CONNECTION_ID, p_reviews: null, p_snapshot: { maps_uri: snapshot.mapsUri } });
  });

  it("revokeConnection is one POST to gbp_revoke_connection: the revoke, the snapshot and the review delete land together", async () => {
    const h = harness((req) => (req.table === `rpc/${GBP_REVOKE_CONNECTION_RPC}` ? json(true) : json(null, 404)));
    await h.store.revokeConnection(CONNECTION_ID, NOW);
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]).toMatchObject({ method: "POST", table: `rpc/${GBP_REVOKE_CONNECTION_RPC}`, body: { p_connection_id: CONNECTION_ID, p_at: NOW.toISOString() } });
  });

  it("before 0062 is applied, revokeConnection falls back to the two writes in order, so a disconnect still drops the Content; any other error is thrown", async () => {
    const h = harness((req) => (req.table === `rpc/${GBP_REVOKE_CONNECTION_RPC}` ? json({ code: "PGRST202", message: "Could not find the function", details: null, hint: null }, 404) : json([])));
    await h.store.revokeConnection(CONNECTION_ID, NOW);
    expect(h.requests.map((r) => [r.method, r.table])).toEqual([
      ["POST", `rpc/${GBP_REVOKE_CONNECTION_RPC}`],
      ["PATCH", "gbp_connections"],
      ["DELETE", "reviews"],
    ]);
    expect(h.requests[1]!.body).toEqual({ revoked_at: NOW.toISOString(), snapshot_fetched_at: null, new_review_uri: null, maps_uri: null, average_rating: null, total_review_count: null });
    expect(h.requests[1]!.params.get("id")).toBe(`eq.${CONNECTION_ID}`);
    expect(h.requests[1]!.params.get("revoked_at")).toBe("is.null");
    expect(h.requests[2]!.params.get("connection_id")).toBe(`eq.${CONNECTION_ID}`);
    const down = harness(() => json({ code: "57P01", message: "terminating connection", details: null, hint: null }, 500));
    await expect(down.store.revokeConnection(CONNECTION_ID, NOW)).rejects.toBeInstanceOf(DbError);
    expect(down.requests.every((r) => r.table === `rpc/${GBP_REVOKE_CONNECTION_RPC}`)).toBe(true);
  });

  it("replaceReviews refuses a set with mixed fetch times before any request (INV-6)", async () => {
    const h = harness(() => json("cached"));
    await expect(h.store.replaceReviews(CONNECTION_ID, [review, { ...review, id: "r2", fetchedAt: new Date(NOW.getTime() + 1) }])).rejects.toThrow(/same fetch time/);
    expect(h.requests).toHaveLength(0);
  });

  it("purgeBefore is one POST to 0046's purge_gbp_content with the cutoff, and answers its count", async () => {
    const h = harness((req) => (req.table === `rpc/${PURGE_GBP_CONTENT_RPC}` ? json(3) : json(null, 404)));
    const cutoff = new Date(NOW.getTime() - 29 * 86_400_000);
    expect(await h.store.purgeBefore(cutoff)).toBe(3);
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]).toMatchObject({ method: "POST", table: `rpc/${PURGE_GBP_CONTENT_RPC}`, body: { p_cutoff: cutoff.toISOString() } });
  });

  it("reviews reads the cache by connection, newest on Google first, and maps the 0046 columns; the round trip holds a row's shape", async () => {
    const h = harness(() =>
      json([
        { id: "r1", connection_id: CONNECTION_ID, author: "Dana K.", rating: 5, comment: "Fixed it.", created_at_google: "2026-11-01T15:00:00+00:00", owner_reply: "Thanks.", fetched_at: "2026-11-12T03:00:00+00:00" },
        { id: "r3", connection_id: CONNECTION_ID, author: null, rating: 4, comment: null, created_at_google: null, owner_reply: null, fetched_at: "2026-11-12T03:00:00+00:00" },
      ]),
    );
    const rows = await h.store.reviews(CONNECTION_ID);
    expect(rows).toEqual([
      { id: "r1", connectionId: CONNECTION_ID, author: "Dana K.", rating: 5, comment: "Fixed it.", createdAt: new Date("2026-11-01T15:00:00.000Z"), ownerReply: "Thanks.", fetchedAt: NOW },
      { id: "r3", connectionId: CONNECTION_ID, author: "A Google user", rating: 4, comment: "", createdAt: NOW, fetchedAt: NOW },
    ]);
    expect(h.requests[0]!.params.get("connection_id")).toBe(`eq.${CONNECTION_ID}`);
    expect(h.requests[0]!.params.get("order")).toContain("created_at_google.desc");
  });
});

describe("postgresGbpStore: consent and the action log (INV-1)", () => {
  const grantRow = { id: GRANT_ID, class: "site_reviews", granted_by: "owner:acct_owner", granted_at: "2026-11-12T03:00:00+00:00", method: "portal_toggle", evidence: "the words shown", revoked_at: null };

  it("grant inserts the exact words shown with the class and method, by tenant id", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(grantRow));
    const g = await h.store.grant({ tenantSlug: SLUG, class: "site_reviews", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "the words shown" });
    expect(h.requests[1]).toMatchObject({ method: "POST", table: "consent_grants", body: { tenant_id: TENANT_ID, class: "site_reviews", granted_by: "owner:acct_owner", method: "portal_toggle", evidence: "the words shown", granted_at: NOW.toISOString() } });
    expect(g).toMatchObject({ id: GRANT_ID, tenantSlug: SLUG, class: "site_reviews", revokedAt: null });
  });

  it("activeGrant reads one live portal_toggle row of the class, newest first; revokeGrants dates only the live rows of the named classes", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(grantRow));
    expect(await h.store.activeGrant(SLUG, "site_reviews")).toMatchObject({ id: GRANT_ID });
    const read = h.requests[1]!;
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("class")).toBe("eq.site_reviews");
    expect(read.params.get("method")).toBe("eq.portal_toggle");
    expect(read.params.get("revoked_at")).toBe("is.null");
    expect(read.params.get("order")).toContain("granted_at.desc");

    const revoking = harness((req) => tenantLookup(req) ?? json([]));
    await revoking.store.revokeGrants(SLUG, ["profile_info", "site_reviews"], NOW);
    const patch = revoking.requests[1]!;
    expect(patch).toMatchObject({ method: "PATCH", table: "consent_grants", body: { revoked_at: NOW.toISOString() } });
    expect(patch.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch.params.get("class")).toBe("in.(profile_info,site_reviews)");
    expect(patch.params.get("revoked_at")).toBe("is.null");
    await revoking.store.revokeGrants(SLUG, [], NOW);
    expect(revoking.requests).toHaveLength(2);
  });

  it("logAction refuses a missing consent grant id before any request, else inserts one row and reads it back", async () => {
    const h = harness((req) => tenantLookup(req) ?? json({ id: "f".repeat(8) + "-ffff-4fff-8fff-ffffffffffff", consent_grant_id: GRANT_ID, class: "profile_info", action: "gbp.update", target: `locations/${REF.locationId}`, payload: { changes: [{ field: "phone", after: "(313) 555-0142" }] }, performed_at: "2026-11-12T03:00:00+00:00", notified_at: null }));
    await expect(h.store.logAction({ tenantSlug: SLUG, consentGrantId: "", class: "profile_info", action: "gbp.update", target: "x", payload: null, performedAt: NOW })).rejects.toThrow(/consent_grant_id is NOT NULL/);
    expect(h.requests).toHaveLength(0);
    const row = await h.store.logAction({ tenantSlug: SLUG, consentGrantId: GRANT_ID, class: "profile_info", action: "gbp.update", target: `locations/${REF.locationId}`, payload: { changes: [{ field: "phone", after: "(313) 555-0142" }] }, performedAt: NOW });
    expect(h.requests[1]).toMatchObject({ method: "POST", table: "action_log", body: { tenant_id: TENANT_ID, consent_grant_id: GRANT_ID, class: "profile_info", action: "gbp.update", target: `locations/${REF.locationId}`, performed_at: NOW.toISOString() } });
    expect(row).toMatchObject({ tenantSlug: SLUG, consentGrantId: GRANT_ID, action: "gbp.update", notifiedAt: null, performedAt: NOW });
    const actions = harness((req) => tenantLookup(req) ?? json([]));
    expect(await actions.store.actions(SLUG)).toEqual([]);
    expect(actions.requests[1]!.params.get("order")).toContain("performed_at.asc");
  });

  it("actions reads past the row cap", async () => {
    const action = (i: number) => ({ id: `ffffffff-ffff-4fff-8fff-${String(i).padStart(12, "0")}`, consent_grant_id: GRANT_ID, class: "reviews", action: "replyToReview", target: `r${i}`, payload: null, performed_at: "2026-11-12T03:00:00+00:00", notified_at: null });
    const all = Array.from({ length: 1001 }, (_, i) => action(i));
    const h = harness((req) => tenantLookup(req) ?? json(all.slice(Number(req.params.get("offset") ?? 0), Number(req.params.get("offset") ?? 0) + 1000)));
    expect(await h.store.actions(SLUG)).toHaveLength(1001);
  });

  it("markNotified dates only an unstamped row of this tenant, and sends nothing for an id that is not one", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([]));
    await h.store.markNotified(SLUG, GRANT_ID, NOW);
    const patch = h.requests[1]!;
    expect(patch).toMatchObject({ method: "PATCH", table: "action_log", body: { notified_at: NOW.toISOString() } });
    expect(patch.params.get("id")).toBe(`eq.${GRANT_ID}`);
    expect(patch.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch.params.get("notified_at")).toBe("is.null");
    await h.store.markNotified(SLUG, "unrecorded:abc", NOW);
    expect(h.requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
  });

  it("recentWrites reads the newest profile writes across tenants, with each slug", async () => {
    const h = harness(() => json([{ id: "f".repeat(8) + "-ffff-4fff-8fff-ffffffffffff", consent_grant_id: GRANT_ID, class: "posts", action: "social.google.post", target: "p1", payload: null, performed_at: "2026-11-12T03:00:00+00:00", notified_at: null, tenants: { slug: SLUG } }]));
    expect(await h.store.recentWrites(50)).toMatchObject([{ tenantSlug: SLUG, action: "social.google.post", performedAt: NOW }]);
    expect(h.requests).toHaveLength(1);
    const { params, method, table } = h.requests[0]!;
    expect({ method, table }).toEqual({ method: "GET", table: "action_log" });
    expect(params.get("action")).toContain("gbp.update");
    expect(params.get("action")).toContain("social.google.post");
    expect(params.get("action")).toContain("replyToReview");
    expect(params.get("order")).toContain("performed_at.desc");
    expect(params.get("limit")).toBe("50");
  });
});

describe("everything refuses while GBP_ENABLED is false", () => {
  it("the entry points answer disabled before the postgres store sends a single request", async () => {
    const h = harness(() => json(null, 500));
    expect(await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", classes: ["profile_info"], allowDraftCopy: true }, { store: h.store })).toEqual({ ok: false, reason: "disabled" });
    const connection = { id: CONNECTION_ID, tenantSlug: SLUG, ref: REF, inviteId: INVITE_ID, grantedAt: NOW, revokedAt: null, lastSyncedAt: null, snapshotFetchedAt: null, newReviewUri: null, mapsUri: null, averageRating: null, totalReviewCount: null };
    const gbp = fakeGbpProvider({ locations: [LOCATION], reviews: { [`${REF.accountId}/${REF.locationId}`]: reviewPage() } });
    expect(await syncReviews(connection, { store: h.store, gbp })).toEqual({ status: "refused", reason: "disabled" });
    expect(h.requests).toHaveLength(0);
  });
});

describe("postgresGbpStore: a row added mid-read", () => {
  const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  it("is not repeated by invites", async () => {
    const all = Array.from({ length: 1001 }, (_, i) => ({ ...inviteRow({ id: id(i) }), tenants: { slug: SLUG } }));
    // Newest first: an insert after page one pushes its last row onto page two.
    const h = harness((req) => json(Number(req.params.get("offset") ?? 0) === 0 ? all.slice(0, 1000) : all.slice(999)));
    const found = await h.store.invites();
    expect(found).toHaveLength(1001);
    expect(new Set(found.map((i) => i.id)).size).toBe(1001);
  });
});

describe("postgresGbpStore: an action added mid-read", () => {
  it("is not repeated by actions", async () => {
    const all = Array.from({ length: 1001 }, (_, i) => ({ id: `ffffffff-ffff-4fff-8fff-${String(i).padStart(12, "0")}`, consent_grant_id: GRANT_ID, class: "reviews", action: "replyToReview", target: `r${i}`, payload: null, performed_at: "2026-11-12T03:00:00+00:00", notified_at: null }));
    const h = harness((req) => tenantLookup(req) ?? json(Number(req.params.get("offset") ?? 0) === 0 ? all.slice(0, 1000) : all.slice(999)));
    const found = await h.store.actions(SLUG);
    expect(found).toHaveLength(1001);
    expect(new Set(found.map((a) => a.id)).size).toBe(1001);
  });
});
