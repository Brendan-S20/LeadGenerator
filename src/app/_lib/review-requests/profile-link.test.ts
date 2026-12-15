import { describe, expect, it } from "vitest";
import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { REF, SLUG } from "@/app/_lib/gbp/testing";
import { reviewLinkFor } from "./link";
import { profileReviewUriFor } from "./profile-link";
import { ownerReviewView } from "./store";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";

/**
 * Issue #65: one resolver for the profile's own review link, used by the cron
 * context and the owner's view. Nothing is read while either flag is off.
 */

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY = 86_400_000;
const PROFILE = "https://g.page/r/CabcDEF123456/review";
const PLACE = "ChIJN1t_tDeuEmsRUsoyG83frY4";
const ON = { reviewRequestsEnabled: true, gbpEnabled: true, now: () => NOW } as const;
const snapshot = { newReviewUri: PROFILE, mapsUri: null, averageRating: null, totalReviewCount: null };

async function connected(position = 1, fetchedAt = NOW, locationId: string = REF.locationId) {
  const store = memoryGbpStore();
  const invite = await store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:x", invitedAt: NOW, locationPosition: position });
  const conn = await store.saveConnection({ tenantSlug: SLUG, ref: { ...REF, locationId }, inviteId: invite.id, grantedAt: NOW });
  await store.markSynced(conn.id, fetchedAt, snapshot);
  return { store, invite, conn };
}

describe("profileReviewUriFor", () => {
  it("returns the primary location's link from a live, fresh connection", async () => {
    const { store } = await connected();
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => store })).toBe(PROFILE);
  });

  it("reads nothing while REVIEW_REQUESTS_ENABLED or GBP_ENABLED is false", async () => {
    const { store } = await connected();
    let reads = 0;
    const counting: GbpStore = new Proxy(store, { get: (t, k) => { reads++; return (t as never)[k]; } });
    expect(await profileReviewUriFor(SLUG, { ...ON, reviewRequestsEnabled: false, store: () => counting })).toBeNull();
    expect(await profileReviewUriFor(SLUG, { ...ON, gbpEnabled: false, store: () => counting })).toBeNull();
    expect(await profileReviewUriFor(SLUG, { now: () => NOW, store: () => counting })).toBeNull();
    expect(reads).toBe(0);
  });

  it("is null in files mode, where there is no store", async () => {
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => null })).toBeNull();
  });

  it("is null for a revoked connection", async () => {
    const { store, conn } = await connected();
    await store.revokeConnection(conn.id, NOW);
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => store })).toBeNull();
  });

  it("is null for a snapshot past the store's retention, and kept inside it", async () => {
    const stale = await connected(1, new Date(NOW.getTime() - 30 * DAY));
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => stale.store })).toBeNull();
    const fresh = await connected(1, new Date(NOW.getTime() - 28 * DAY));
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => fresh.store })).toBe(PROFILE);
  });

  it("takes only the primary location: a second location's link is never used", async () => {
    const second = await connected(2);
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => second.store })).toBeNull();
    const both = await connected(1);
    const inv2 = await both.store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:x", invitedAt: NOW, locationPosition: 2 });
    const c2 = await both.store.saveConnection({ tenantSlug: SLUG, ref: { ...REF, locationId: "5550001111" }, inviteId: inv2.id, grantedAt: NOW });
    await both.store.markSynced(c2.id, NOW, { ...snapshot, newReviewUri: "https://g.page/r/COTHER000000/review" });
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => both.store })).toBe(PROFILE);
  });

  it("is null when the connection has no link, or the store read throws", async () => {
    const { store, conn } = await connected();
    await store.markSynced(conn.id, NOW, { ...snapshot, newReviewUri: null });
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => store })).toBeNull();
    const broken: GbpStore = new Proxy(store, { get: () => () => Promise.reject(new Error("db down")) });
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => broken })).toBeNull();
    expect(await profileReviewUriFor(SLUG, { ...ON, store: () => { throw new Error("no store"); } })).toBeNull();
  });
});

describe("the owner sees the link the email carries", () => {
  it("prefers the profile link, and falls back to the Place ID when none or on a read error", async () => {
    const db = fakeDb();
    await db.tenants.insert({ orgId: (await db.organizations.getIdByName(NORTH_ORG_NAME))!, slug: SLUG });
    db.setTenantPlaceId(SLUG, PLACE);
    const placeUrl = reviewLinkFor(PLACE);
    const GROWTH = { state: "active", tier: "growth" } as const;
    const withProfile = await ownerReviewView(SLUG, GROWTH, { table: db.reviewCustomers, enabled: true, profileReviewUri: async () => PROFILE });
    expect(withProfile).toMatchObject({ kind: "ready", reviewUrl: reviewLinkFor(PLACE, PROFILE) });
    expect(reviewLinkFor(PLACE, PROFILE)).not.toBe(placeUrl);
    const none = await ownerReviewView(SLUG, GROWTH, { table: db.reviewCustomers, enabled: true, profileReviewUri: async () => null });
    expect(none).toMatchObject({ reviewUrl: placeUrl });
  });
});
