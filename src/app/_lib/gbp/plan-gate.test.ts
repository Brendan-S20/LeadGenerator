import { describe, expect, it } from "vitest";
import { recordOwnerInvite } from "./manager";
import { gbpPlanAllows, type GbpPlanOf } from "./plan";
import { approveOwnerProfileSync, ownerProfileSyncView, type ProfilePanelDeps } from "./profile-panel";
import { memoryGbpStore } from "./store";
import { SLUG, connectedManager, noticeReady } from "./testing";
import { ownerManagerView, ownerSecondManagerView } from "./views";

/**
 * Issue #64: Google connect and profile changes are Growth and Command, and
 * no connect entry shows while the consent wording is a draft. The flag is on
 * here by test injection only.
 */

const EMAIL = "manager@customerready.test";
const planOf =
  (tier: "foundation" | "growth" | "command", state: "active" | "past_due" | "canceled" = "active"): GbpPlanOf =>
  async () => ({ state, tier });
const invite = { tenantSlug: SLUG, invitedBy: "owner:a", classes: ["profile_info" as const], allowDraftCopy: true };
const viewDeps = (store = memoryGbpStore(), connectAllowed = true) => ({ enabled: true, store, inviteEmail: EMAIL, connectAllowed, allowDraftCopy: true });

describe("who may connect Google (issue #64)", () => {
  it.each(["growth", "command"] as const)("%s, active or past due, may", async (tier) => {
    for (const state of ["active", "past_due"] as const) {
      expect(await recordOwnerInvite(invite, { enabled: true, store: memoryGbpStore(), planOf: planOf(tier, state) })).toMatchObject({ ok: true });
    }
  });

  it.each([
    ["foundation", "active"],
    ["foundation", "past_due"],
    ["growth", "canceled"],
    ["command", "canceled"],
  ] as const)("%s, %s, is refused and nothing is written", async (tier, state) => {
    const store = memoryGbpStore();
    expect(gbpPlanAllows({ tier, state })).toBe(false);
    expect(await recordOwnerInvite(invite, { enabled: true, store, planOf: planOf(tier, state) })).toEqual({ ok: false, reason: "plan" });
    expect(await store.latestInvite(SLUG)).toBeNull();
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
  });

  it("reads no plan while the flag is off", async () => {
    let read = 0;
    const r = await recordOwnerInvite(invite, { store: memoryGbpStore(), planOf: async () => (read++, { state: "active", tier: "growth" }) });
    expect(r).toEqual({ ok: false, reason: "disabled" });
    expect(read).toBe(0);
  });
});

describe("the connect entry on /account", () => {
  it("shows for an allowed plan, and not for a plan that is refused", async () => {
    expect(await ownerManagerView(SLUG, viewDeps())).toMatchObject({ status: "not_started", canConnect: true });
    expect(await ownerManagerView(SLUG, viewDeps(memoryGbpStore(), false))).toEqual({ kind: "hidden", planRefused: true });
    // Hidden either way; the mark only lets the section answer a refused post.
    expect(await ownerSecondManagerView(SLUG, viewDeps(memoryGbpStore(), false), true)).toEqual({ kind: "hidden", planRefused: true });
  });

  it("is hidden on every plan while the consent wording is a draft", async () => {
    const deps = { ...viewDeps(), allowDraftCopy: false };
    expect(await ownerManagerView(SLUG, deps)).toEqual({ kind: "hidden" });
    expect(await ownerManagerView(SLUG, { ...deps, store: null })).toEqual({ kind: "hidden" });
    expect(await ownerSecondManagerView(SLUG, deps, true)).toBeNull();
  });

  it("an owner who drops to Foundation still sees the connection, to disconnect it", async () => {
    const { store } = await connectedManager();
    expect(await ownerManagerView(SLUG, viewDeps(store, false))).toMatchObject({ kind: "ready", status: "accepted", canConnect: false });
  });
});

describe("profile changes (issue #64)", () => {
  async function panel(plan: GbpPlanOf): Promise<{ deps: ProfilePanelDeps; built: () => number; connectionId: string }> {
    const { store, gbp, connection } = await connectedManager();
    let built = 0;
    const deps: ProfilePanelDeps = {
      enabled: true,
      noticeReady,
      store,
      gbp: () => (built++, gbp),
      planOf: plan,
      inputsOf: async () => ({ facts: { phone: "(734) 555-0199", hours: {}, serviceArea: [], services: [] }, confirmed: new Set(["phone"]) }),
      notify: async () => undefined,
    };
    return { deps, built: () => built, connectionId: connection.id };
  }

  it.each(["growth", "command"] as const)("%s sees the plan and may approve it", async (tier) => {
    const { deps, connectionId } = await panel(planOf(tier));
    const view = await ownerProfileSyncView(SLUG, deps);
    expect(view.kind).toBe("preview");
    if (view.kind === "preview") expect(await approveOwnerProfileSync(SLUG, view.planId, connectionId, deps)).toBe("written");
  });

  it("Foundation sees nothing, and approving a plan it saw before writes nothing and calls no Google", async () => {
    let tier: "growth" | "foundation" = "growth";
    const { deps, built, connectionId } = await panel(async () => ({ state: "active", tier }));
    const view = await ownerProfileSyncView(SLUG, deps);
    if (view.kind !== "preview") throw new Error(view.kind);
    tier = "foundation";
    const before = built();
    expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "hidden" });
    expect(await approveOwnerProfileSync(SLUG, view.planId, connectionId, deps)).toBe("unavailable");
    expect(built()).toBe(before);
    expect(await deps.store!.recentWrites(5)).toEqual([]);
  });
});
