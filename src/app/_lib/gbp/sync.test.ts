import { describe, expect, it } from "vitest";
import { ConsentRecordError } from "@/lib/consent";
import { memoryGbpStore, type GbpStore } from "./store";
import { planIdOf, previewProfileSync, purgeExpired, syncProfile, syncReviews, type ProfileSyncArgs, type SyncDeps } from "./sync";
import { REF, SLUG, connectedManager, noticeReady } from "./testing";

const NOW = new Date("2026-11-09T15:00:00Z");
const DAY = 86_400_000;
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const FRI_LINE = "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-18:00, Sat closed, Sun closed";
const facts = (over: Record<string, unknown> = {}) => ({ phone: "313-555-0142", hours, serviceArea: [], services: [], ...over });

async function connected(store: GbpStore = memoryGbpStore()) {
  const { connection, gbp } = await connectedManager({ store, now: NOW });
  return { store, connection, gbp };
}

/** The owner reads the preview and approves exactly that plan (slice 64-A). */
async function previewThenApprove(args: ProfileSyncArgs, deps: SyncDeps) {
  const p = await previewProfileSync(args, deps);
  return syncProfile({ ...args, approvedPlanId: p.status === "preview" ? p.planId : "none" }, deps);
}

describe("profile sync: the owner approves before anything is written (issue #64, slice 64-A)", () => {
  it("the preview reads Google and writes nothing, logs nothing", async () => {
    const { store, connection, gbp } = await connected();
    const p = await previewProfileSync({ connection, facts: facts(), confirmed: new Set(["phone", "hours"]) }, { enabled: true, noticeReady, store, gbp, now: () => NOW });
    expect(p.status).toBe("preview");
    expect(p.status === "preview" && p.plan.changes.map((c) => c.field)).toEqual(["hours"]);
    expect(p.status === "preview" && p.planId).toMatch(/^[0-9a-f]{64}$/);
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("no approval, no write: an id the owner never saw writes nothing", async () => {
    const { store, connection, gbp } = await connected();
    const r = await syncProfile({ connection, facts: facts(), confirmed: new Set(["hours"]), approvedPlanId: "0".repeat(64) }, { enabled: true, noticeReady, store, gbp });
    expect(r.status).toBe("plan_changed");
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("a fact that moves after the preview is not written on the old approval", async () => {
    const { store, connection, gbp } = await connected();
    const deps = { enabled: true, noticeReady, store, gbp };
    const p = await previewProfileSync({ connection, facts: facts(), confirmed: new Set(["hours"]) }, deps);
    expect(p.status).toBe("preview");
    const moved = await syncProfile({ connection, facts: facts({ hours: { ...hours, sat: "9:00-12:00" } }), confirmed: new Set(["hours"]), approvedPlanId: p.status === "preview" ? p.planId : "" }, deps);
    expect(moved.status).toBe("plan_changed");
    expect(moved.status === "plan_changed" && moved.planId).not.toBe(p.status === "preview" && p.planId);
    expect(gbp.writes).toHaveLength(0);
  });

  it("a disconnect that lands while the plan is read writes nothing, even with the grant still live (another location)", async () => {
    const { store, connection, gbp } = await connected();
    const args = { connection, facts: facts(), confirmed: new Set(["hours"]) };
    const p = await previewProfileSync(args, { enabled: true, noticeReady, store, gbp });
    const racing = {
      ...gbp,
      getLocation: async (ref: Parameters<typeof gbp.getLocation>[0]) => {
        const location = await gbp.getLocation(ref);
        await store.revokeConnection(connection.id, NOW);
        return location;
      },
    } as typeof gbp;
    const r = await syncProfile({ ...args, approvedPlanId: p.status === "preview" ? p.planId : "" }, { enabled: true, noticeReady, store, gbp: racing });
    expect(r).toEqual({ status: "refused", reason: "revoked" });
    expect(await store.activeGrant(SLUG, "profile_info")).not.toBeNull();
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("a disconnect that lands during the last grant read writes nothing (another location keeps the grant)", async () => {
    const { store, connection, gbp } = await connected();
    const args = { connection, facts: facts(), confirmed: new Set(["hours"]) };
    const p = await previewProfileSync(args, { enabled: true, noticeReady, store, gbp });
    let reads = 0;
    const racing: GbpStore = {
      ...store,
      async activeGrant(slug, cls) {
        const grant = await store.activeGrant(slug, cls);
        // The first read is the plan's; the second is the one the write relies on.
        if (++reads === 2) await store.revokeConnection(connection.id, NOW);
        return grant;
      },
    };
    const r = await syncProfile({ ...args, approvedPlanId: p.status === "preview" ? p.planId : "" }, { enabled: true, noticeReady, store: racing, gbp });
    expect(r).toEqual({ status: "refused", reason: "revoked" });
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("the plan id is the patch only, in a fixed key order", () => {
    const a = planIdOf({ patch: { phone: "313-555-0142", websiteUri: "https://x.example/" }, changes: [], skipped: [] });
    const b = planIdOf({ patch: { websiteUri: "https://x.example/", phone: "313-555-0142" }, changes: [], skipped: [{ field: "services", reason: "needs_google_ids" }] });
    expect(a).toBe(b);
  });

  it("the preview refuses with the flag off, before any read of Google", async () => {
    const { store, connection, gbp } = await connected();
    let reads = 0;
    const counting = { ...gbp, getLocation: (...a: Parameters<typeof gbp.getLocation>) => (reads++, gbp.getLocation(...a)) };
    expect(await previewProfileSync({ connection, facts: facts(), confirmed: new Set(["hours"]) }, { store, gbp: counting })).toEqual({ status: "refused", reason: "disabled" });
    expect(reads).toBe(0);
  });
});

describe("profile sync (issue #64), mocked Business Profile", () => {
  it("a confirmed hours change reaches the profile on the profile_info grant and logs our value only", async () => {
    const { store, connection, gbp } = await connected();
    const grant = await store.activeGrant(SLUG, "profile_info");
    const result = await previewThenApprove({ connection, facts: facts(), confirmed: new Set(["phone", "hours"]) }, { enabled: true, noticeReady, store, gbp, now: () => NOW });
    expect(result.status).toBe("written");
    expect(gbp.writes).toEqual([{ kind: "updateInfo", ref: REF, patch: { hours }, consentGrantId: grant!.id }]);
    expect(gbp.location(REF)?.hours?.fri).toBe("8:00-18:00");
    const log = await store.actions(SLUG);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ consentGrantId: grant!.id, class: "profile_info", action: "gbp.update", target: `locations/${REF.locationId}`, notifiedAt: null });
    expect(log[0]!.payload).toEqual({ changes: [{ field: "hours", after: FRI_LINE }] });
    // INV-6: Google's prior value is not in the append-only log.
    expect(JSON.stringify(log[0]!.payload)).not.toContain("Fri 8:00-17:00");
  });

  it("never reverts Google: a pending update or a change on Google since our write is left for a person", async () => {
    const { store, connection, gbp } = await connected();
    await previewThenApprove({ connection, facts: facts(), confirmed: new Set(["hours"]) }, { enabled: true, noticeReady, store, gbp, now: () => NOW });
    // Google (or the owner) then changes Friday on Google.
    await gbp.updateInfo({ ref: REF, patch: { hours: { ...hours, fri: "8:00-16:00" } }, consentGrantId: "6f1c2a4e-1d2b-4c3d-9e8f-0a1b2c3d4e5f" });
    const before = gbp.writes.length;
    const again = await previewThenApprove({ connection, facts: facts({ hours: { ...hours, sat: "9:00-12:00" } }), confirmed: new Set(["hours"]) }, { enabled: true, noticeReady, store, gbp });
    expect(again.status).toBe("nothing_to_write");
    expect(again.status === "nothing_to_write" && again.plan.skipped).toContainEqual({ field: "hours", reason: "changed_on_google" });
    expect(gbp.writes.length).toBe(before);

    const fresh = await connected();
    fresh.gbp.suggest(REF, ["regularHours"]);
    const pending = await previewThenApprove({ connection: fresh.connection, facts: facts(), confirmed: new Set(["hours"]) }, { enabled: true, noticeReady, store: fresh.store, gbp: fresh.gbp });
    expect(pending.status === "nothing_to_write" && pending.plan.skipped).toContainEqual({ field: "hours", reason: "google_update_pending" });
    expect(fresh.gbp.writes).toHaveLength(0);
  });

  it("a second run with the same confirmed facts writes nothing: a sync is not a reconciliation", async () => {
    const { store, connection, gbp } = await connected();
    await previewThenApprove({ connection, facts: facts(), confirmed: new Set(["hours"]) }, { enabled: true, noticeReady, store, gbp });
    const second = await previewThenApprove({ connection, facts: facts(), confirmed: new Set(["hours"]) }, { enabled: true, noticeReady, store, gbp });
    expect(second.status).toBe("nothing_to_write");
    expect(gbp.writes).toHaveLength(1);
  });

  it("writes nothing the owner has not confirmed", async () => {
    const { store, connection, gbp } = await connected();
    const unconfirmed = await previewThenApprove({ connection, facts: facts({ phone: "313-555-0199" }), confirmed: new Set() }, { enabled: true, noticeReady, store, gbp });
    expect(unconfirmed.status).toBe("nothing_to_write");
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("refuses with the flag off, and with no profile_info grant", async () => {
    const { store, connection, gbp } = await connected();
    const args = { connection, facts: facts({ phone: "313-555-0199" }), confirmed: new Set(["phone"]) };
    expect(await previewThenApprove(args, { store, gbp })).toEqual({ status: "refused", reason: "disabled" });
    await store.revokeGrants(SLUG, ["profile_info"], NOW);
    expect(await previewThenApprove(args, { enabled: true, noticeReady, store, gbp })).toEqual({ status: "refused", reason: "no_consent" });
    expect(gbp.writes).toHaveLength(0);
  });

  it("logs nothing when Google refuses the write", async () => {
    const { store, connection, gbp } = await connected();
    gbp.failNext("unauthorized");
    await expect(previewThenApprove({ connection, facts: facts({ phone: "313-555-0199", hours: {} }), confirmed: new Set(["phone"]) }, { enabled: true, noticeReady, store, gbp })).rejects.toThrow(/unauthorized/);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("a write that lands with no log row raises ConsentRecordError for the operator, never a silent pass (finding 7)", async () => {
    let fail = false;
    const store = memoryGbpStore({ failLogAction: () => fail });
    const { connection, gbp } = await connected(store);
    fail = true;
    const err = await previewThenApprove({ connection, facts: facts({ phone: "313-555-0199", hours: {} }), confirmed: new Set(["phone"]) }, { enabled: true, noticeReady, store, gbp }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConsentRecordError);
    expect(gbp.writes).toHaveLength(1);
    // The phone itself must not leak. The message carries a random grant UUID,
    // which can contain "313" or "555" by chance, so match the number's tail
    // (555, up to three separators, 0199), not its digits alone (#548).
    // Separators exclude hex digits, so UUID text cannot read as a separator.
    const PHONE_TAIL = /555[^\da-f]{0,3}0199/i;
    expect(PHONE_TAIL.test("(313) 555-0199")).toBe(true);
    expect(PHONE_TAIL.test("555-0199")).toBe(true);
    expect(String((err as Error).message)).not.toMatch(PHONE_TAIL);
  });
});

describe("review sync and the purge (issue #64, INV-6)", () => {
  it("caches the newest page dated now, with the profile's links and aggregate, on the site_reviews grant", async () => {
    const { store, connection, gbp } = await connected();
    expect(await syncReviews(connection, { enabled: true, noticeReady, store, gbp, now: () => NOW })).toEqual({ status: "synced", count: 4 });
    const cached = await store.reviews(connection.id);
    expect(cached.every((r) => r.fetchedAt.getTime() === NOW.getTime())).toBe(true);
    const [c] = await store.connections(SLUG);
    expect(c).toMatchObject({ lastSyncedAt: NOW, snapshotFetchedAt: NOW, newReviewUri: "https://g.page/r/CabcDEF123456/review", averageRating: 4.5, totalReviewCount: 4 });
  });

  it("purges reviews and the snapshot at 29 days, inside Google's 30", async () => {
    const { store, connection, gbp } = await connected();
    await syncReviews(connection, { enabled: true, noticeReady, store, gbp, now: () => NOW });
    expect(await purgeExpired(store, new Date(NOW.getTime() + 28 * DAY))).toBe(0);
    expect(await purgeExpired(store, new Date(NOW.getTime() + 29 * DAY + 60_000))).toBe(4);
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ snapshotFetchedAt: null, newReviewUri: null, mapsUri: null, averageRating: null });
  });

  it("a disconnect that lands while Google is answering caches nothing for the revoked connection", async () => {
    const { store, connection, gbp } = await connected();
    const racing = {
      ...gbp,
      listReviews: async (ref: Parameters<typeof gbp.listReviews>[0]) => {
        const page = await gbp.listReviews(ref);
        await store.revokeGrants(SLUG, ["profile_info", "site_reviews"], NOW);
        await store.revokeConnection(connection.id, NOW);
        return page;
      },
    } as typeof gbp;
    expect(await syncReviews(connection, { enabled: true, noticeReady, store, gbp: racing, now: () => NOW })).toEqual({ status: "refused", reason: "revoked" });
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ lastSyncedAt: null, snapshotFetchedAt: null, mapsUri: null, newReviewUri: null });
  });

  it("a site_reviews grant revoked while Google is answering caches nothing", async () => {
    const { store, connection, gbp } = await connected();
    const racing = {
      ...gbp,
      listReviews: async (ref: Parameters<typeof gbp.listReviews>[0]) => {
        const page = await gbp.listReviews(ref);
        await store.revokeGrants(SLUG, ["site_reviews"], NOW);
        return page;
      },
    } as typeof gbp;
    expect(await syncReviews(connection, { enabled: true, noticeReady, store, gbp: racing, now: () => NOW })).toEqual({ status: "refused", reason: "no_consent" });
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ snapshotFetchedAt: null });
  });

  it("a disconnect that lands after the re-read, as the write begins, is refused by the store's own guard: the cache is one write and nothing of it lands", async () => {
    const { store, connection, gbp } = await connected();
    const racing: GbpStore = {
      ...store,
      async cacheReviews(id, at, rows, snapshot) {
        await store.revokeConnection(id, NOW);
        return store.cacheReviews(id, at, rows, snapshot);
      },
    };
    expect(await syncReviews(connection, { enabled: true, noticeReady, store: racing, gbp, now: () => NOW })).toEqual({ status: "refused", reason: "revoked" });
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ lastSyncedAt: null, snapshotFetchedAt: null, mapsUri: null, newReviewUri: null, averageRating: null });
    // And straight at the store: nothing is cached for a revoked connection, by any of the three writes.
    const [row] = await store.connections(SLUG);
    const review = { ...(await gbp.listReviews(REF)).reviews[0]!, connectionId: row!.id, fetchedAt: NOW };
    const snapshot = { newReviewUri: "x", mapsUri: "y", averageRating: 5, totalReviewCount: 1 };
    expect(await store.cacheReviews(row!.id, NOW, [review], snapshot)).toBe("revoked");
    await store.replaceReviews(row!.id, [review]);
    await store.markSynced(row!.id, NOW, snapshot);
    expect(await store.reviews(row!.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ snapshotFetchedAt: null, mapsUri: null, averageRating: null });
  });

  it("the store's one write refuses without a live site_reviews grant, and for an unknown connection, writing nothing", async () => {
    const { store, connection, gbp } = await connected();
    const review = { ...(await gbp.listReviews(REF)).reviews[0]!, connectionId: connection.id, fetchedAt: NOW };
    const snapshot = { newReviewUri: "x", mapsUri: "y", averageRating: 5, totalReviewCount: 1 };
    expect(await store.cacheReviews("00000000-0000-4000-8000-000000000000", NOW, [review], snapshot)).toBe("not_found");
    await store.revokeGrants(SLUG, ["site_reviews"], NOW);
    expect(await store.cacheReviews(connection.id, NOW, [review], snapshot)).toBe("no_consent");
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ snapshotFetchedAt: null, lastSyncedAt: null });
    await store.grant({ tenantSlug: SLUG, class: "site_reviews", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "words" });
    expect(await store.cacheReviews(connection.id, NOW, [review], snapshot)).toBe("cached");
    expect((await store.reviews(connection.id)).map((r) => r.id)).toEqual([review.id]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ snapshotFetchedAt: NOW, lastSyncedAt: NOW, mapsUri: "y" });
  });

  it("refuses with the flag off, or without the site_reviews grant; a Google reviews grant does not stand in", async () => {
    const { store, connection, gbp } = await connected();
    expect(await syncReviews(connection, { store, gbp })).toEqual({ status: "refused", reason: "disabled" });
    await store.revokeGrants(SLUG, ["site_reviews"], NOW);
    await store.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: "x", grantedAt: NOW, method: "portal_toggle", evidence: "replies" });
    expect(await syncReviews(connection, { enabled: true, noticeReady, store, gbp })).toEqual({ status: "refused", reason: "no_consent" });
  });
});
