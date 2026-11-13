import { describe, expect, it } from "vitest";
import { GbpError } from "@/lib/providers/gbp";
import { disconnectOnCancel, type CancelDisconnectLog } from "./cancel";
import { GBP_CONNECT_CLASSES } from "./consent";
import { disconnectManager, type ManagerAdapters } from "./manager";
import { memoryGbpStore, type GbpStore } from "./store";
import { connectedManager, REF, SLUG } from "./testing";

/**
 * Issue #64: a canceled subscription ends the Business Profile connection.
 * Google is the fakes throughout; `http` records any attempt to reach it and
 * stays empty.
 */

const NOW = new Date("2026-11-12T03:00:00.000Z");
const logged = () => {
  const events: CancelDisconnectLog[] = [];
  return { events, log: (e: CancelDisconnectLog) => void events.push(e) };
};
const bound = (adapters: () => ManagerAdapters, now: () => Date = () => NOW) => (slug: string, deps: { store: GbpStore }) => disconnectManager(slug, { store: deps.store, adapters, now });

describe("disconnectOnCancel", () => {
  it("a connected tenant: grants revoked, the connection revoked and its Content dropped at once, our manager account taken off the profile", async () => {
    const { store, connection, google, gbp } = await connectedManager();
    // Cache a snapshot and reviews first, so the disconnect has Content to drop.
    const page = await gbp.listReviews(REF);
    expect(await store.cacheReviews(connection.id, NOW, page.reviews.map((r) => ({ ...r, connectionId: connection.id, fetchedAt: NOW })), { newReviewUri: "https://g.page/r/CabcDEF123456/review", mapsUri: "https://maps.google.com/maps?cid=1", averageRating: 4.5, totalReviewCount: 4 })).toBe("cached");
    expect(await store.reviews(connection.id)).toHaveLength(4);
    const { events, log } = logged();

    const outcome = await disconnectOnCancel(SLUG, { store, disconnect: bound(google.adapters), log });

    expect(outcome).toEqual({ status: "disconnected", state: "removed", googleAnswered: true });
    for (const cls of GBP_CONNECT_CLASSES) expect(await store.activeGrant(SLUG, cls)).toBeNull();
    const [row] = await store.connections(SLUG);
    expect(row).toMatchObject({ revokedAt: NOW, snapshotFetchedAt: null, mapsUri: null, newReviewUri: null, averageRating: null, totalReviewCount: null });
    expect(await store.reviews(connection.id)).toEqual([]);
    expect(await store.liveConnectionForLocation(REF.locationId)).toBeNull();
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "removed", removeRequestedAt: NOW, removedAt: NOW });
    expect(google.manager.calls.filter((c) => c.method === "removeManager")).toEqual([{ method: "removeManager", arg: REF.locationId }]);
    // Off the profile: the fake no longer lists the location for our account.
    expect((await google.manager.listManagedLocations()).some((l) => l.locationId === REF.locationId)).toBe(false);
    expect(google.http).toEqual([]);
    expect(events).toEqual([{ event: "gbp.cancel.disconnected", tenantSlug: SLUG, state: "removed", googleAnswered: true }]);
    // The cache can never come back for the revoked connection.
    expect(await store.cacheReviews(connection.id, NOW, [], { newReviewUri: null, mapsUri: null, averageRating: null, totalReviewCount: null })).toBe("revoked");
  });

  it("a Google refusal on the removal still revokes our side first, and leaves the removal for the retry against INV-5's deadline", async () => {
    const { store, connection, google } = await connectedManager();
    const failing: ManagerAdapters = {
      ...google.adapters(),
      manager: { ...google.manager, removeManager: async () => Promise.reject(new GbpError("unavailable", "Google answered 503", 503)) },
    };
    const outcome = await disconnectOnCancel(SLUG, { store, disconnect: bound(() => failing), log: () => undefined });
    expect(outcome).toEqual({ status: "disconnected", state: "accepted", googleAnswered: false });
    expect((await store.connections(SLUG))[0]).toMatchObject({ id: connection.id, revokedAt: NOW });
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted", removeRequestedAt: NOW, removedAt: null, lastFailure: "remove_failed", lastFailureKind: "unavailable" });
  });

  it("nothing connected is not_connected, writing nothing; no store is no_store; a thrown disconnect is failed and logged, never thrown", async () => {
    const store = memoryGbpStore();
    let built = 0;
    const adapters = () => {
      built++;
      throw new Error("not reached");
    };
    expect(await disconnectOnCancel(SLUG, { store, disconnect: bound(adapters), log: () => undefined })).toEqual({ status: "not_connected" });
    expect(built).toBe(0);
    expect(await store.connections(SLUG)).toEqual([]);
    expect(await disconnectOnCancel(SLUG, { store: null })).toEqual({ status: "no_store" });

    const { events, log } = logged();
    const throwing = async () => Promise.reject(new Error("database away"));
    expect(await disconnectOnCancel(SLUG, { store, disconnect: throwing, log })).toEqual({ status: "failed" });
    expect(events).toEqual([{ event: "gbp.cancel.disconnect_failed", tenantSlug: SLUG }]);
    const loud = () => {
      throw new Error("logger down");
    };
    expect(await disconnectOnCancel(SLUG, { store, disconnect: throwing, log: loud })).toEqual({ status: "failed" });
  });

  it("while GBP_ENABLED is false nothing can be connected, so a cancel writes nothing and never builds a Google adapter", async () => {
    const store = memoryGbpStore();
    const { recordInviteSent } = await import("./manager");
    expect(await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", classes: ["profile_info"], allowDraftCopy: true }, { store })).toEqual({ ok: false, reason: "disabled" });
    let built = 0;
    const real = (slug: string, deps: { store: GbpStore }) =>
      disconnectManager(slug, {
        store: deps.store,
        adapters: () => {
          built++;
          throw new Error("must not be built");
        },
      });
    expect(await disconnectOnCancel(SLUG, { store, disconnect: real, log: () => undefined })).toEqual({ status: "not_connected" });
    expect(built).toBe(0);
    expect(await store.invites()).toEqual([]);
  });
});
