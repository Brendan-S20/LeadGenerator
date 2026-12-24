import { describe, expect, it } from "vitest";
import { profileManagerAccessOf } from "@/app/_lib/accounts/tenant-state";
import { disconnectManager, pollManagerInvitations, recordInviteSent } from "./manager";
import { memoryGbpStore } from "./store";
import { SLUG, connectedManager, managerGoogle, namesOf, growthPlan } from "./testing";
import { opsManagerView, ownerManagerView, ownerSecondManagerView } from "./views";

const NOW = new Date("2026-11-09T15:00:00Z");
const EMAIL = "manager@customerready.test";

describe("the /account view of the manager steps", () => {
  it("is hidden while the flag is off, and reads nothing", async () => {
    const store = memoryGbpStore();
    let reads = 0;
    const counting = {
      ...store,
      latestInvite: async (s: string) => {
        reads++;
        return await store.latestInvite(s);
      },
    };
    expect(await ownerManagerView(SLUG, { store: counting, inviteEmail: EMAIL, connectAllowed: true, allowDraftCopy: true })).toEqual({ kind: "hidden" });
    expect(reads).toBe(0);
  });

  it("is unavailable with no store or no configured invite address", async () => {
    expect(await ownerManagerView(SLUG, { enabled: true, store: null, inviteEmail: EMAIL, connectAllowed: true, allowDraftCopy: true })).toEqual({ kind: "unavailable" });
    expect(await ownerManagerView(SLUG, { enabled: true, store: memoryGbpStore(), inviteEmail: null, connectAllowed: true, allowDraftCopy: true })).toEqual({ kind: "unavailable" });
  });

  it("walks not started, invited, accepted, removing and removed", async () => {
    const store = memoryGbpStore();
    const view = () => ownerManagerView(SLUG, { enabled: true, store, inviteEmail: EMAIL, connectAllowed: true, allowDraftCopy: true });
    expect(await view()).toMatchObject({ kind: "ready", status: "not_started", inviteEmail: EMAIL, since: null });
    await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:a", classes: [], allowDraftCopy: true }, { enabled: true, store, now: () => NOW });
    expect(await view()).toMatchObject({ status: "invited", since: NOW });
    const google = managerGoogle();
    await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now: () => NOW });
    expect(await view()).toMatchObject({ status: "accepted" });
    google.manager.failNext("removeManager", "unavailable");
    await disconnectManager(SLUG, { store, adapters: google.adapters, now: () => NOW });
    expect(await view()).toMatchObject({ status: "removing", since: NOW });
    const { retryManagerRemovals } = await import("./manager");
    await retryManagerRemovals({ store, adapters: google.adapters, now: () => NOW });
    expect(await view()).toMatchObject({ status: "removed" });
  });

  it("shows declined with its reason for an Owner invitation", async () => {
    const store = memoryGbpStore();
    await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:a", classes: [], allowDraftCopy: true }, { enabled: true, store, now: () => NOW });
    await pollManagerInvitations({ enabled: true, store, adapters: managerGoogle({ role: "OWNER" }).adapters, businessNameOf: namesOf(), planOf: growthPlan, now: () => NOW });
    expect(await ownerManagerView(SLUG, { enabled: true, store, inviteEmail: EMAIL, connectAllowed: true, allowDraftCopy: true })).toMatchObject({ status: "declined", declineReason: "not_manager_role" });
  });
});

describe("the /ops view of invitations and acceptance", () => {
  it("is off while the flag is off, and reads nothing", async () => {
    expect(await opsManagerView({ store: memoryGbpStore() })).toEqual({ kind: "off" });
  });

  it("counts each state and puts failed and overdue removals first", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    await recordInviteSent({ tenantSlug: "bravo-heating", invitedBy: "owner:b", classes: [], allowDraftCopy: true }, { enabled: true, store, now: () => NOW });
    google.manager.failNext("removeManager", "unavailable");
    await disconnectManager(SLUG, { store, adapters: google.adapters, now: () => NOW });
    const view = await opsManagerView({ enabled: true, store, now: new Date("2026-11-20T15:00:00Z") });
    if (view.kind !== "rows") throw new Error(view.kind);
    expect(view.counts).toEqual({ invited: 1, pending: 0, accepted: 1, declined: 0, removed: 0 });
    expect(view.failing).toBe(1);
    expect(view.overdue).toBe(1);
    expect(view.rows[0]).toMatchObject({ tenantSlug: SLUG, failure: "remove_failed", failureKind: "unavailable", removalOverdue: true });
    expect(view.rows[0]!.removalDueBy!.toISOString().slice(0, 10)).toBe("2026-11-18");
    expect(view.rows[1]).toMatchObject({ tenantSlug: "bravo-heating", state: "invited", failure: null });
  });
});

describe("profileManagerAccessOf reads the manager record", () => {
  it("is false for every tenant today (flag off, no app store)", async () => {
    expect(await profileManagerAccessOf(SLUG)).toBe(false);
    expect(await profileManagerAccessOf("any-tenant")).toBe(false);
  });
});

describe("issue #474: location 2's view", () => {
  const deps = (store = memoryGbpStore()) => ({ enabled: true, store, inviteEmail: EMAIL, connectAllowed: true, allowDraftCopy: true, allowSecondLocation: true });

  it("shows nothing while the flag is off, or when location 2 is not offered and holds nothing", async () => {
    const store = memoryGbpStore();
    expect(await ownerSecondManagerView(SLUG, { store, inviteEmail: EMAIL, connectAllowed: true, allowDraftCopy: true, allowSecondLocation: true }, true)).toBeNull();
    expect(await ownerSecondManagerView(SLUG, deps(store), false)).toBeNull();
    expect(await ownerSecondManagerView(SLUG, deps(store), true)).toMatchObject({ status: "not_started" });
  });

  it("keeps showing an invitation on file after the offer ends, so it can be taken back, and ops names the location", async () => {
    const store = memoryGbpStore();
    await recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:a", classes: [], locationPosition: 2, allowDraftCopy: true }, { enabled: true, store, now: () => NOW, allowSecondLocation: true });
    expect(await ownerSecondManagerView(SLUG, deps(store), false)).toMatchObject({ status: "invited" });
    expect(await ownerManagerView(SLUG, deps(store))).toMatchObject({ status: "not_started" });
    expect(await opsManagerView({ enabled: true, store, now: NOW })).toMatchObject({ rows: [{ tenantSlug: SLUG, locationPosition: 2 }] });
  });
});

describe("the /ops list of recent profile writes (#64)", () => {
  it("lists syncs, Google posts and review replies newest first, names fields only, and marks a missing notice late after 36 hours", async () => {
    const store = memoryGbpStore();
    const base = { tenantSlug: SLUG, consentGrantId: "grant-1", class: "profile_info" as const, target: "locations/1" };
    await store.logAction({ ...base, action: "gbp.update", payload: { changes: [{ field: "phone", after: "(313) 555-0142" }, { field: "hours", after: "x" }] }, performedAt: new Date("2026-11-01T00:00:00Z") });
    await store.logAction({ ...base, class: "posts", action: "social.google.post", payload: {}, performedAt: new Date("2026-11-02T00:00:00Z") });
    await store.logAction({ ...base, class: "posts", action: "social.facebook.post", payload: {}, performedAt: new Date("2026-11-02T01:00:00Z") });
    await store.logAction({ ...base, class: "reviews", action: "replyToReview", target: "review-1", payload: null, performedAt: new Date("2026-11-02T02:00:00Z") });
    const view = await opsManagerView({ enabled: true, store, now: new Date("2026-11-03T00:00:00Z") });
    expect(view).toMatchObject({
      writes: [
        { what: "Review reply", noticeLate: false },
        { what: "Google post", noticeLate: false },
        { what: "Phone number, Hours", noticeLate: true },
      ],
    });
    expect(JSON.stringify(view)).not.toContain("555-0142");
  });

  it("keeps the invitations when the log read fails", async () => {
    const store = { ...memoryGbpStore(), recentWrites: async () => Promise.reject(new Error("down")) };
    expect(await opsManagerView({ enabled: true, store })).toMatchObject({ kind: "rows", writes: null });
  });
});

describe("no second location while grants are per business", () => {
  const live = (store: ReturnType<typeof memoryGbpStore>) => ({ enabled: true, store, inviteEmail: "a@example.test", connectAllowed: true, allowDraftCopy: true, packOf: async () => "roofing" });
  const send = (store: ReturnType<typeof memoryGbpStore>, locationPosition: number, allowSecondLocation?: boolean) =>
    recordInviteSent(
      { tenantSlug: SLUG, invitedBy: "owner:a", classes: ["profile_info"], locationPosition, allowDraftCopy: true },
      { enabled: true, store, now: () => NOW, items: null, packOf: async () => "roofing", allowSecondLocation },
    );

  it("refuses location 2 and records nothing, and does not offer it", async () => {
    const store = memoryGbpStore();
    expect(await send(store, 2)).toEqual({ ok: false, reason: "bad_location" });
    expect(await store.tenantInvites(SLUG)).toEqual([]);
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
    expect(await ownerSecondManagerView(SLUG, live(store), true)).toBeNull();
  });

  it("with location 2 already connected: it stays visible, and location 1 is refused and not offered", async () => {
    const store = memoryGbpStore();
    expect((await send(store, 2, true)).ok).toBe(true);
    expect(await ownerSecondManagerView(SLUG, live(store), true)).toMatchObject({ status: "invited" });
    expect(await send(store, 1)).toEqual({ ok: false, reason: "bad_location" });
    expect(await ownerManagerView(SLUG, live(store))).toEqual({ kind: "hidden" });
    expect((await store.tenantInvites(SLUG)).map((i) => i.locationPosition)).toEqual([2]);
    expect(await store.activeGrant(SLUG, "profile_info")).not.toBeNull();
  });
});
