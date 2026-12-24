import { describe, expect, it } from "vitest";
import { GbpError, fakeGbpManagerProvider } from "@/lib/providers/gbp";
import { GBP_CONSENT_WORDING } from "./consent";
import { GBP_ENABLED } from "./flag";
import {
  disconnectManager,
  managerAccessOf,
  pollManagerInvitations,
  recordInviteSent,
  removalDueBy,
  retryManagerRemovals,
  verifyManagerAccess,
  type ManagerLog,
} from "./manager";
import { memoryGbpStore } from "./store";
import { syncProfile, syncReviews } from "./sync";
import { ownerStatusOf } from "./views";
import { BUSINESS_NAME, INVITATION, MANAGER_ACCOUNT, REF, SLUG, connectedManager, managerGoogle, namesOf, growthPlan, tradesPack } from "./testing";

/**
 * The manager model (compliance finding 4 on PR #147; Brendan, 2026-11-10,
 * 1:46 AM ET: "Build the Google Business Profile manager model"). The owner
 * invites CustomerReady's own account as Manager; we accept as that account,
 * check the location and that the client still owns it, and on disconnect we
 * take that account off the profile (INV-5). Google is faked throughout.
 */

const NOW = new Date("2026-11-09T15:00:00Z");
const now = () => NOW;
const BOTH = ["profile_info", "site_reviews"] as const;
const sentArgs = { tenantSlug: SLUG, invitedBy: "owner:acct_owner", classes: BOTH, allowDraftCopy: true };

async function invited(store = memoryGbpStore()) {
  const r = await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack });
  if (!r.ok) throw new Error(r.reason);
  return { store, invite: r.invite };
}

describe("the flag: nothing calls Google or records anything while GBP_ENABLED is false", () => {
  it("the flag is false in code", () => {
    expect(GBP_ENABLED).toBe(false);
  });

  it("the owner's 'I sent it' refuses with disabled and writes nothing", async () => {
    const store = memoryGbpStore();
    expect(await recordInviteSent(sentArgs, { store, now })).toEqual({ ok: false, reason: "disabled" });
    expect(await store.invites()).toEqual([]);
    for (const cls of BOTH) expect(await store.activeGrant(SLUG, cls)).toBeNull();
  });

  it("the poller refuses with disabled before it builds an adapter", async () => {
    const google = managerGoogle();
    expect(await pollManagerInvitations({ store: memoryGbpStore(), adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now })).toEqual({ status: "disabled" });
    expect(google.built()).toBe(0);
    expect(google.manager.calls).toEqual([]);
  });

  it("no tenant has manager access while the flag is off, even over an accepted record", async () => {
    const { store } = await connectedManager({ now: NOW });
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(true);
    expect(await managerAccessOf(SLUG, { store })).toBe(false);
  });

  it("disconnect stays available with the flag off, and an invitation not yet seen at Google needs no call", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    const result = await disconnectManager(SLUG, { store, adapters: google.adapters, now });
    expect(result).toEqual({ ok: true, state: "removed", googleAnswered: true });
    expect(google.built()).toBe(0);
    expect(google.http).toEqual([]);
    for (const cls of BOTH) expect(await store.activeGrant(SLUG, cls)).toBeNull();
  });
});

describe("the owner says they sent the invitation", () => {
  it("records the invitation as invited and a grant per ticked class with the exact words", async () => {
    const { store, invite } = await invited();
    expect(invite).toMatchObject({ tenantSlug: SLUG, state: "invited", invitedBy: "owner:acct_owner", googleInvitation: null, ref: null });
    expect((await store.activeGrant(SLUG, "profile_info"))?.evidence).toBe(GBP_CONSENT_WORDING.profile_info);
    expect((await store.activeGrant(SLUG, "site_reviews"))?.method).toBe("portal_toggle");
    expect(await store.activeGrant(SLUG, "reviews")).toBeNull();
  });

  it("refuses while the consent wording is a draft (it is still draft_pending_compliance)", async () => {
    const store = memoryGbpStore();
    expect(await recordInviteSent({ ...sentArgs, allowDraftCopy: false }, { enabled: true, store, now, packOf: tradesPack })).toEqual({ ok: false, reason: "copy_not_approved" });
  });

  it("grants only the ticked classes, and none for none (compliance finding 3)", async () => {
    const store = memoryGbpStore();
    const r = await recordInviteSent({ ...sentArgs, classes: [] }, { enabled: true, store, now, packOf: tradesPack });
    expect(r.ok && r.grantIds).toEqual([]);
    for (const cls of BOTH) expect(await store.activeGrant(SLUG, cls)).toBeNull();
  });

  it("refuses a second open invitation for the same tenant", async () => {
    const { store } = await invited();
    expect(await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack })).toEqual({ ok: false, reason: "already_open" });
  });
});

describe("accepting through the Account Management API, as our manager account", () => {
  it("matches the invitation to the tenant, accepts it, checks it, and records the connection with no token", async () => {
    const { store, connection, manager } = await connectedManager({ now: NOW });
    expect(connection).toMatchObject({ tenantSlug: SLUG, ref: REF, revokedAt: null });
    expect(Object.keys(connection)).not.toContain("refreshTokenEnc");
    expect(JSON.stringify(connection)).not.toMatch(/token/i);
    const invite = await store.latestInvite(SLUG);
    expect(invite).toMatchObject({ state: "accepted", googleInvitation: INVITATION, ref: REF, lastFailure: null });
    expect(connection.inviteId).toBe(invite!.id);
    expect(manager.calls.map((c) => c.method)).toEqual(["listPendingInvitations", "acceptInvitation", "listManagedLocations", "listLocationAdmins"]);
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(true);
  });

  it("INV-5: refuses an Owner invitation, declines it at Google, and tells the owner to send Manager", async () => {
    const { store } = await invited();
    const google = managerGoogle({ role: "OWNER" });
    const r = await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now });
    expect(r).toMatchObject({ status: "polled", accepted: 0, declined: 1 });
    expect(google.manager.calls.map((c) => c.method)).toEqual(["listPendingInvitations", "declineInvitation"]);
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "declined", declineReason: "not_manager_role" });
    expect(await store.connections(SLUG)).toEqual([]);
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(false);
    // The owner may send a new one.
    expect((await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack })).ok).toBe(true);
  });

  it("leaves an invitation it cannot match to exactly one tenant for ops, and accepts nothing", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    const r = await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf({ [SLUG]: "Some Other Name" }), planOf: growthPlan, now });
    expect(r).toMatchObject({ accepted: 0, unmatched: 1 });
    expect(google.manager.calls.map((c) => c.method)).toEqual(["listPendingInvitations"]);
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "invited" });
  });

  it("two tenants with the same confirmed name: neither is matched, nothing is accepted", async () => {
    const store = memoryGbpStore();
    await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack });
    await recordInviteSent({ ...sentArgs, tenantSlug: "woodward-plumbing-2" }, { enabled: true, store, now, packOf: tradesPack });
    const google = managerGoogle();
    const r = await pollManagerInvitations({
      enabled: true,
      store,
      adapters: google.adapters,
      businessNameOf: namesOf({ [SLUG]: BUSINESS_NAME, "woodward-plumbing-2": BUSINESS_NAME }), planOf: growthPlan,
      now,
    });
    expect(r).toMatchObject({ accepted: 0, unmatched: 1 });
    expect(google.manager.calls.some((c) => c.method === "acceptInvitation")).toBe(false);
  });

  it("a failed accept stays pending with accept_failed for ops, and the next poll accepts it", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    google.manager.failNext("acceptInvitation", "unavailable");
    const deps = { enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now };
    expect(await pollManagerInvitations(deps)).toMatchObject({ failed: 1, accepted: 0 });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "pending", googleInvitation: INVITATION, lastFailure: "accept_failed", lastFailureKind: "unavailable" });
    expect(await pollManagerInvitations(deps)).toMatchObject({ accepted: 1 });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted", lastFailure: null });
  });

  it("an accept that landed but whose check failed is finished on the next poll", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    google.manager.failNext("listManagedLocations", "unavailable");
    const deps = { enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now };
    expect(await pollManagerInvitations(deps)).toMatchObject({ failed: 1 });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "pending", lastFailure: "accept_failed" });
    expect(await pollManagerInvitations(deps)).toMatchObject({ accepted: 1 });
  });

  it("a connection saved without its invitation being marked accepted is finished on the next poll, and a disconnect then removes us", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    const broken = { ...store, updateInvite: async (id: string, p: Parameters<typeof store.updateInvite>[1]) => {
      if (p.state === "accepted") throw new Error("write failed");
      return store.updateInvite(id, p);
    } };
    const deps = { enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now };
    await expect(pollManagerInvitations({ ...deps, store: broken })).rejects.toThrow("write failed");
    expect(await store.connections(SLUG)).toHaveLength(1);
    // Google lists an accepted invitation no longer.
    const after = managerGoogle({ invite: false });
    expect(await pollManagerInvitations({ ...deps, adapters: after.adapters })).toMatchObject({ accepted: 1, failed: 0 });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted", ref: REF, lastFailure: null });
    expect(await store.connections(SLUG)).toHaveLength(1);
    await disconnectManager(SLUG, { store, adapters: after.adapters, now });
    expect(after.manager.calls.map((c) => c.method)).toContain("removeManager");
  });

  it("one invitation's unexpected error does not stop the next one, and the pass still fails", async () => {
    const store = memoryGbpStore();
    const other = "other-roofing";
    await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack });
    await recordInviteSent({ ...sentArgs, tenantSlug: other }, { enabled: true, store, now, packOf: tradesPack });
    const manager = fakeGbpManagerProvider({
      managerAccountId: MANAGER_ACCOUNT,
      locations: [
        { locationId: REF.locationId, title: BUSINESS_NAME, owners: ["accounts/555000111"] },
        { locationId: "222", title: "Other Roofing", owners: ["accounts/555000111"] },
      ],
      invitations: [
        { name: INVITATION, role: "OWNER", locationId: REF.locationId },
        { name: `${INVITATION}2`, role: "OWNER", locationId: "222" },
      ],
    });
    const broken = { ...store, updateInvite: async (id: string, p: Parameters<typeof store.updateInvite>[1]) => {
      if ((await store.latestInvite(SLUG))!.id === id) throw new Error("write failed");
      return store.updateInvite(id, p);
    } };
    const { gbp } = managerGoogle();
    const poll = pollManagerInvitations({ enabled: true, store: broken, adapters: () => ({ manager, gbp }), businessNameOf: namesOf({ [SLUG]: BUSINESS_NAME, [other]: "Other Roofing" }), planOf: growthPlan, now });
    await expect(poll).rejects.toThrow("write failed");
    expect(await store.latestInvite(other)).toMatchObject({ state: "declined", declineReason: "not_manager_role" });
  });

  it("an unreadable business name stops matching by title, since that tenant may share it", async () => {
    const { store } = await invited();
    await recordInviteSent({ ...sentArgs, tenantSlug: "woodward-plumbing-2" }, { enabled: true, store, now, packOf: tradesPack });
    const google = managerGoogle();
    const businessNameOf = async (slug: string) => {
      if (slug !== SLUG) throw new Error("read failed");
      return BUSINESS_NAME;
    };
    await expect(pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf, planOf: growthPlan, now })).rejects.toThrow("read failed");
    expect(google.manager.calls.map((c) => c.method)).toEqual(["listPendingInvitations"]);
  });

  it("logs identifiers only", async () => {
    const logs: ManagerLog[] = [];
    const { store } = await invited();
    const google = managerGoogle({ role: "OWNER" });
    await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now, log: (e) => logs.push(e) });
    expect(logs).toEqual([{ event: "gbp.manager.declined", tenantSlug: SLUG, invitation: INVITATION, reason: "not_manager_role" }]);
    expect(JSON.stringify(logs)).not.toContain(BUSINESS_NAME);
  });
});

/**
 * Keeper item 5 and its follow-ups on PR #147, carried over from the old
 * finishConnect: the location and the account must both be reachable, now
 * read with CustomerReady's manager credential instead of the owner's token,
 * and the client must still own the profile.
 */
describe("the reachability checks, against the manager credential", () => {
  it("passes for the test location", async () => {
    const google = managerGoogle();
    await google.manager.acceptInvitation(INVITATION);
    expect(await verifyManagerAccess(REF, google.adapters())).toEqual({ ok: true });
  });

  it("refuses location_not_accessible when the manager account cannot read the location", async () => {
    const google = managerGoogle({ locations: [] });
    await google.manager.acceptInvitation(INVITATION);
    expect(await verifyManagerAccess(REF, google.adapters())).toEqual({ ok: false, reason: "location_not_accessible" });
  });

  it("refuses account_mismatch when the location is not filed under our manager account", async () => {
    const google = managerGoogle();
    await google.manager.acceptInvitation(INVITATION);
    const { manager, gbp } = google.adapters();
    // Readable by id, but not in our account's own location list.
    const elsewhere = { ...gbp, accountHoldsLocation: async () => false };
    expect(await verifyManagerAccess(REF, { manager, gbp: elsewhere })).toEqual({ ok: false, reason: "account_mismatch" });
  });

  it("refuses account_not_accessible when the account read is refused", async () => {
    const google = managerGoogle();
    await google.manager.acceptInvitation(INVITATION);
    const { manager, gbp } = google.adapters();
    const refusing = { ...gbp, accountHoldsLocation: async () => Promise.reject(new GbpError("unauthorized", "the account answered 403", 403)) };
    expect(await verifyManagerAccess(REF, { manager, gbp: refusing })).toEqual({ ok: false, reason: "account_not_accessible" });
  });

  it("INV-5: refuses when we would hold Owner, not Manager", async () => {
    const google = managerGoogle();
    google.manager.setAdmins(REF.locationId, [
      { name: `locations/${REF.locationId}/admins/o0`, account: "accounts/555000111", role: "PRIMARY_OWNER", pending: false },
      { name: `locations/${REF.locationId}/admins/cr`, account: `accounts/${MANAGER_ACCOUNT}`, role: "OWNER", pending: false },
    ]);
    expect(await verifyManagerAccess(REF, google.adapters())).toEqual({ ok: false, reason: "not_manager_role" });
  });

  it("INV-5: refuses when no one but us would be left as owner", async () => {
    const google = managerGoogle();
    google.manager.setAdmins(REF.locationId, [{ name: `locations/${REF.locationId}/admins/cr`, account: `accounts/${MANAGER_ACCOUNT}`, role: "MANAGER", pending: false }]);
    expect(await verifyManagerAccess(REF, google.adapters())).toEqual({ ok: false, reason: "no_owner" });
  });

  it("a refused check after accepting takes us back off the profile and records why", async () => {
    const { store } = await invited();
    const google = managerGoogle({ locations: [] });
    const r = await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now });
    expect(r).toMatchObject({ declined: 1, accepted: 0 });
    expect(google.manager.calls.at(-1)).toEqual({ method: "removeManager", arg: REF.locationId });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "declined", declineReason: "location_not_accessible", lastFailure: null });
    expect(await store.connections(SLUG)).toEqual([]);
  });

  it("refuses a location another tenant holds live, and does not take the other tenant's access away (keeper item 1)", async () => {
    const { store } = await connectedManager({ now: NOW });
    await recordInviteSent({ ...sentArgs, tenantSlug: "bravo-heating" }, { enabled: true, store, now, packOf: tradesPack });
    const google = managerGoogle();
    await google.manager.acceptInvitation(INVITATION);
    google.manager.invite({ name: `accounts/${MANAGER_ACCOUNT}/invitations/inv2`, role: "MANAGER", locationId: REF.locationId });
    const r = await pollManagerInvitations({
      enabled: true,
      store,
      adapters: google.adapters,
      businessNameOf: namesOf({ [SLUG]: BUSINESS_NAME, "bravo-heating": BUSINESS_NAME }), planOf: growthPlan,
      now,
    });
    expect(r).toMatchObject({ declined: 1 });
    expect(await store.latestInvite("bravo-heating")).toMatchObject({ state: "declined", declineReason: "location_taken" });
    expect(google.manager.calls.some((c) => c.method === "removeManager")).toBe(false);
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(true);
  });
});

describe("disconnect removes CustomerReady as manager (INV-5)", () => {
  it("revokes grants and the connection first, drops cached Content, then takes our account off the profile", async () => {
    const { store, connection, gbp, google } = await connectedManager({ now: NOW });
    await syncReviews(connection, { enabled: true, store, gbp });
    expect((await store.reviews(connection.id)).length).toBeGreaterThan(0);

    const result = await disconnectManager(SLUG, { store, adapters: google.adapters, now });
    expect(result).toEqual({ ok: true, state: "removed", googleAnswered: true });
    expect(google.manager.calls.at(-1)).toEqual({ method: "removeManager", arg: REF.locationId });
    expect((await google.manager.listManagedLocations()).map((l) => l.locationId)).not.toContain(REF.locationId);
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "removed", removeRequestedAt: NOW, removedAt: NOW });
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
    expect(await store.reviews(connection.id)).toEqual([]);
    const [revoked] = await store.connections(SLUG);
    expect(revoked).toMatchObject({ snapshotFetchedAt: null, mapsUri: null });
    const sync = await syncProfile(
      { connection: revoked!, facts: { phone: "313-555-0199", hours: {}, serviceArea: [], services: [] }, confirmed: new Set(["phone"]), approvedPlanId: "any" },
      { enabled: true, store, gbp },
    );
    expect(sync).toEqual({ status: "refused", reason: "revoked" });
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(false);
  });

  const repliesOn = (store: Awaited<ReturnType<typeof connectedManager>>["store"]) =>
    store.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "test" });

  it("takes the reply permission with the last connection, so reconnecting does not bring it back", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    await repliesOn(store);
    await disconnectManager(SLUG, { store, adapters: google.adapters, now });
    expect(await store.activeGrant(SLUG, "reviews")).toBeNull();
    expect((await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack })).ok).toBe(true);
    expect(await store.activeGrant(SLUG, "reviews")).toBeNull();
  });

  it("takes it when no location stays connected, even with another invitation still open", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    await repliesOn(store);
    expect((await recordInviteSent({ ...sentArgs, locationPosition: 2 }, { enabled: true, store, now, packOf: tradesPack, allowSecondLocation: true })).ok).toBe(true);
    await disconnectManager(SLUG, { store, adapters: google.adapters, now }, 1);
    expect(await store.activeGrant(SLUG, "reviews")).toBeNull();
    expect(await store.activeGrant(SLUG, "profile_info")).not.toBeNull();
  });

  it("keeps it while another location stays connected", async () => {
    const { store, connection, google } = await connectedManager({ now: NOW });
    await repliesOn(store);
    await store.saveConnection({ tenantSlug: SLUG, ref: { ...connection.ref, locationId: "2" }, inviteId: "other", grantedAt: NOW });
    await disconnectManager(SLUG, { store, adapters: google.adapters, now }, 1);
    expect(await store.activeGrant(SLUG, "reviews")).not.toBeNull();
  });

  const postsOn = (store: Awaited<ReturnType<typeof connectedManager>>["store"]) =>
    store.grant({ tenantSlug: SLUG, class: "posts", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "test" });

  it("takes the posting permission with the last connection, so reconnecting does not bring it back", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    await postsOn(store);
    await disconnectManager(SLUG, { store, adapters: google.adapters, now });
    expect(await store.activeGrant(SLUG, "posts")).toBeNull();
    expect((await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack })).ok).toBe(true);
    expect(await store.activeGrant(SLUG, "posts")).toBeNull();
  });

  it("keeps the posting permission while another location stays connected", async () => {
    const { store, connection, google } = await connectedManager({ now: NOW });
    await postsOn(store);
    await store.saveConnection({ tenantSlug: SLUG, ref: { ...connection.ref, locationId: "2" }, inviteId: "other", grantedAt: NOW });
    await disconnectManager(SLUG, { store, adapters: google.adapters, now }, 1);
    expect(await store.activeGrant(SLUG, "posts")).not.toBeNull();
  });

  it("cancelling an invitation that was never accepted keeps the shared posting permission (#674)", async () => {
    const store = memoryGbpStore();
    const google = managerGoogle();
    await postsOn(store);
    await repliesOn(store);
    expect((await recordInviteSent(sentArgs, { enabled: true, store, now, packOf: tradesPack })).ok).toBe(true);
    expect(await disconnectManager(SLUG, { store, adapters: google.adapters, now })).toMatchObject({ ok: true, state: "removed" });
    expect(await store.activeGrant(SLUG, "posts")).not.toBeNull();
    for (const cls of ["reviews", "profile_info", "site_reviews"] as const) expect(await store.activeGrant(SLUG, cls)).toBeNull();
  });

  it("two locations disconnected at the same moment still take both permissions and the connect grants", async () => {
    const { store, connection, google } = await connectedManager({ now: NOW });
    await repliesOn(store);
    await postsOn(store);
    const second = await recordInviteSent({ ...sentArgs, locationPosition: 2 }, { enabled: true, store, now, packOf: tradesPack, allowSecondLocation: true });
    if (!second.ok) throw new Error("invite refused");
    await store.saveConnection({ tenantSlug: SLUG, ref: { ...connection.ref, locationId: "2" }, inviteId: second.invite.id, grantedAt: NOW });
    const deps = { store, adapters: google.adapters, now };
    const both = await Promise.all([disconnectManager(SLUG, deps, 1), disconnectManager(SLUG, deps, 2)]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect((await store.connections(SLUG)).filter((c) => !c.revokedAt)).toEqual([]);
    for (const cls of ["reviews", "posts", "profile_info"] as const) expect(await store.activeGrant(SLUG, cls)).toBeNull();
  });

  it("works with the flag off for an accepted relationship (an owner can always take access back)", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    expect(await disconnectManager(SLUG, { store, adapters: google.adapters, now })).toMatchObject({ ok: true, state: "removed" });
  });

  it("a failed remove at Google keeps our side revoked, shows remove_failed, and the retry finishes it", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    google.manager.failNext("removeManager", "unavailable");
    expect(await disconnectManager(SLUG, { store, adapters: google.adapters, now })).toEqual({ ok: true, state: "accepted", googleAnswered: false });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted", removeRequestedAt: NOW, lastFailure: "remove_failed", lastFailureKind: "unavailable" });
    expect((await store.connections(SLUG))[0]!.revokedAt).not.toBeNull();
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(false);
    const later = new Date(NOW.getTime() + 3_600_000);
    expect(await retryManagerRemovals({ store, adapters: google.adapters, now: () => later })).toEqual({ removed: 1, failed: 0 });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "removed", removedAt: later, lastFailure: null });
  });

  it("a pending invitation is declined at Google, best effort", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    google.manager.failNext("acceptInvitation", "unavailable");
    await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now });
    expect(await disconnectManager(SLUG, { store, adapters: google.adapters, now })).toMatchObject({ ok: true, state: "removed" });
    expect(google.manager.calls.at(-1)).toEqual({ method: "declineInvitation", arg: INVITATION });
  });

  it("refuses not_connected with nothing open", async () => {
    expect(await disconnectManager(SLUG, { store: memoryGbpStore(), adapters: managerGoogle().adapters, now })).toEqual({ ok: false, reason: "not_connected" });
  });

  it("seven business days from the request, skipping weekends", () => {
    // Monday 2026-11-09 plus seven business days is Wednesday 2026-11-18.
    expect(removalDueBy(NOW).toISOString().slice(0, 10)).toBe("2026-11-18");
    // Saturday 2026-11-14 counts from Monday: Tuesday 2026-11-24.
    expect(removalDueBy(new Date("2026-11-14T12:00:00Z")).toISOString().slice(0, 10)).toBe("2026-11-24");
  });
});

describe("tenant isolation in the store", () => {
  it("one tenant's invitation, connection and disconnect never touch another's", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    await recordInviteSent({ ...sentArgs, tenantSlug: "bravo-heating" }, { enabled: true, store, now, packOf: tradesPack });
    expect(await store.latestInvite("bravo-heating")).toMatchObject({ tenantSlug: "bravo-heating", state: "invited" });
    expect(await store.connections("bravo-heating")).toEqual([]);
    expect(await managerAccessOf("bravo-heating", { store, enabled: true })).toBe(false);
    await disconnectManager("bravo-heating", { store, adapters: google.adapters, now });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted" });
    expect(await store.activeGrant(SLUG, "profile_info")).not.toBeNull();
    expect(await managerAccessOf(SLUG, { store, enabled: true })).toBe(true);
  });

  it("the store refuses a connection row that carries a token", async () => {
    const store = memoryGbpStore();
    const row = { tenantSlug: SLUG, ref: REF, inviteId: "x", grantedAt: NOW, refreshTokenEnc: Buffer.from("x") };
    await expect(store.saveConnection(row as never)).rejects.toThrow(/never stores a token/);
  });
});

describe("issue #474: per location", () => {
  const second = { ...sentArgs, locationPosition: 2 };

  it("a location number outside 1 to 5 writes nothing", async () => {
    const store = memoryGbpStore();
    for (const locationPosition of [0, 6, 1.5, Number.NaN]) {
      expect(await recordInviteSent({ ...sentArgs, locationPosition }, { enabled: true, store, now, packOf: tradesPack })).toEqual({ ok: false, reason: "bad_location" });
    }
    expect(await store.invites()).toEqual([]);
  });

  it("location 2 waits, not declined as taken, while Google lists only this tenant's own first profile", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    expect((await recordInviteSent(second, { enabled: true, store, now, packOf: tradesPack, allowSecondLocation: true })).ok).toBe(true);
    // An invitation matched to location 2 and accepted, whose location Google does not list yet.
    const pending = (await store.latestInvite(SLUG, 2))!;
    await store.updateInvite(pending.id, { state: "pending", googleInvitation: `accounts/${MANAGER_ACCOUNT}/invitations/gone` });
    expect(await pollManagerInvitations({ enabled: true, store, now, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan })).toMatchObject({ accepted: 0, declined: 0, failed: 1 });
    expect(await store.latestInvite(SLUG, 2)).toMatchObject({ state: "pending", lastFailure: "location_unresolved" });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "accepted" });
  });

  it("removing location 2 when it was never invited changes nothing on location 1", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    expect(await disconnectManager(SLUG, { store, now, adapters: google.adapters }, 2)).toEqual({ ok: false, reason: "not_connected" });
    expect(await managerAccessOf(SLUG, { enabled: true, store })).toBe(true);
  });
});

describe("disconnect before the next poll, with the accept already at Google", () => {
  const later = () => new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000);

  /** Google took our accept; the poller has not recorded it. */
  async function acceptedAtGoogle() {
    const { store, invite } = await invited();
    const google = managerGoogle();
    await store.updateInvite(invite.id, { state: "pending", googleInvitation: INVITATION });
    await google.manager.acceptInvitation(INVITATION);
    const stillManager = async () => (await google.manager.listManagedLocations()).length === 1;
    return { store, invite, google, stillManager };
  }

  it("is not recorded or shown as removed while we are still a Manager", async () => {
    const w = await acceptedAtGoogle();
    const result = await disconnectManager(SLUG, { store: w.store, adapters: w.google.adapters, now });
    expect(result).toEqual({ ok: true, state: "pending", googleAnswered: false });
    const row = await w.store.latestInvite(SLUG);
    expect(row).toMatchObject({ state: "pending", removeRequestedAt: NOW, removedAt: null, lastFailure: "decline_failed" });
    expect(ownerStatusOf(row)).toBe("removing");

    expect(await retryManagerRemovals({ store: w.store, adapters: w.google.adapters, now: later })).toEqual({ removed: 0, failed: 1 });
    expect(await w.stillManager()).toBe(true);
    expect((await w.store.latestInvite(SLUG))?.removedAt).toBeNull();
    // The poller does not connect it again.
    await pollManagerInvitations({ enabled: true, store: w.store, adapters: w.google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now: later });
    expect((await w.store.connections(SLUG))).toEqual([]);
  });

  it("removes us first when the connection was already saved", async () => {
    const w = await acceptedAtGoogle();
    await w.store.saveConnection({ tenantSlug: SLUG, ref: REF, inviteId: w.invite.id, grantedAt: NOW });
    const result = await disconnectManager(SLUG, { store: w.store, adapters: w.google.adapters, now });
    expect(result).toEqual({ ok: true, state: "removed", googleAnswered: true });
    expect(await w.stillManager()).toBe(false);
  });

  it("settles as removed a day later when we manage nothing unaccounted for", async () => {
    const { store, invite } = await invited();
    await store.updateInvite(invite.id, { state: "pending", googleInvitation: INVITATION });
    const google = managerGoogle({ invite: false });
    await disconnectManager(SLUG, { store, adapters: google.adapters, now });
    expect(await retryManagerRemovals({ store, adapters: google.adapters, now })).toEqual({ removed: 0, failed: 1 });
    expect(await retryManagerRemovals({ store, adapters: google.adapters, now: later })).toEqual({ removed: 1, failed: 0 });
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "removed", removedAt: later(), lastFailure: null });
  });
});

describe("the poller accepts only while the plan allows it (issue #64)", () => {
  const plan = (state: "active" | "past_due" | "canceled", tier: "foundation" | "growth" | "command") => async () => ({ state, tier });

  it.each([
    ["on Foundation", plan("active", "foundation")],
    ["canceled from Growth", plan("canceled", "growth")],
    ["canceled from Command", plan("canceled", "command")],
  ])("does not accept for a business %s, and leaves the invitation as it was", async (_name, planOf) => {
    const { store } = await invited();
    const google = managerGoogle();
    const logs: ManagerLog[] = [];
    const r = await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf, now, log: (e) => logs.push(e) });
    expect(r).toMatchObject({ accepted: 0, declined: 0, failed: 0 });
    expect(google.manager.calls.map((c) => c.method)).toEqual(["listPendingInvitations"]);
    expect(await store.latestInvite(SLUG)).toMatchObject({ state: "invited", googleInvitation: null });
    expect(await store.connections(SLUG)).toEqual([]);
    expect(logs).toEqual([{ event: "gbp.manager.plan_held", tenantSlug: SLUG, invitation: INVITATION }]);
  });

  it("accepts a held invitation once the plan is back, and a past-due plan counts", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    const deps = { enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), now };
    expect(await pollManagerInvitations({ ...deps, planOf: plan("active", "foundation") })).toMatchObject({ accepted: 0 });
    expect(await pollManagerInvitations({ ...deps, planOf: plan("past_due", "growth") })).toMatchObject({ accepted: 1 });
  });

  it("accepts nothing when the plan cannot be read, and reports the error", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    const planOf = async (): Promise<never> => {
      throw new Error("plan read failed");
    };
    await expect(pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf, now })).rejects.toThrow("plan read failed");
    expect(google.manager.calls.map((c) => c.method)).toEqual(["listPendingInvitations"]);
  });

  it("the owner can still cancel a held invitation", async () => {
    const { store } = await invited();
    const google = managerGoogle();
    await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: plan("canceled", "growth"), now });
    expect(await disconnectManager(SLUG, { store, adapters: google.adapters, now })).toEqual({ ok: true, state: "removed", googleAnswered: true });
  });
});
