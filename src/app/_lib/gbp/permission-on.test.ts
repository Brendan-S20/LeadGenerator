import { describe, expect, it, vi } from "vitest";
import { GBP_CONSENT_WORDING } from "./consent";
import { recordInviteSent } from "./manager";
import { turnOffPermission } from "./permission-off";
import { permissionOnView, turnOnPermission, type NewGrant, type PermissionOnDeps } from "./permission-on";
import { memoryGbpStore, type GbpStore } from "./store";
import { growthPlan, REF, SLUG } from "./testing";

/** Issue #64: turning a permission back on is a new consent. Every value is made up. */

const NOW = new Date("2026-12-24T12:00:00.000Z");
const OWNER = "owner:acct_owner";

async function connected(store: GbpStore, slug = SLUG, locationId: string = REF.locationId) {
  const invite = await store.saveInvite({ tenantSlug: slug, invitedBy: OWNER, invitedAt: NOW });
  const ref = { accountId: REF.accountId, locationId };
  const connection = await store.saveConnection({ tenantSlug: slug, ref, inviteId: invite.id, grantedAt: NOW });
  await store.updateInvite(invite.id, { state: "accepted", ref, acceptedAt: NOW, updatedAt: NOW });
  return connection;
}

function setup(patch: Partial<PermissionOnDeps> = {}) {
  const store = memoryGbpStore();
  const record = vi.fn(async (row: NewGrant) => {
    await store.grant(row);
  });
  const deps: PermissionOnDeps = { enabled: true, allowDraftCopy: true, store, planOf: growthPlan, packOf: async () => "roofing", record, now: () => NOW, ...patch };
  return { store, record, deps };
}

const on = (deps: PermissionOnDeps, patch: Partial<Parameters<typeof turnOnPermission>[0]> = {}) => turnOnPermission({ slug: SLUG, grantedBy: OWNER, permission: "profile_info", agreed: true, ...patch }, deps);

describe("turnOnPermission", () => {
  it.each(["profile_info", "site_reviews"] as const)("records a fresh %s grant with the connect flow's words and fields, never reviving the old one", async (permission) => {
    const { store, deps } = setup();
    const invited = await recordInviteSent({ tenantSlug: SLUG, invitedBy: OWNER, classes: [permission], allowDraftCopy: true }, { enabled: true, store, now: () => NOW, packOf: deps.packOf });
    if (!invited.ok) throw new Error(invited.reason);
    const ref = { ...REF };
    await store.saveConnection({ tenantSlug: SLUG, ref, inviteId: invited.invite.id, grantedAt: NOW });
    await store.updateInvite(invited.invite.id, { state: "accepted", ref, acceptedAt: NOW, updatedAt: NOW });
    const first = (await store.activeGrant(SLUG, permission))!;
    await turnOffPermission(SLUG, permission, { enabled: true, store, now: () => NOW });

    expect(await on(deps, { permission })).toBe("on");
    const second = (await store.activeGrant(SLUG, permission))!;
    expect(second.id).not.toBe(first.id);
    const { id: _a, ...fresh } = second;
    const { id: _b, ...original } = first;
    expect(fresh).toEqual(original);
    expect(fresh).toMatchObject({ grantedBy: OWNER, method: "portal_toggle", evidence: GBP_CONSENT_WORDING[permission], revokedAt: null });
  });

  it("a second submit writes nothing more", async () => {
    const { store, record, deps } = setup();
    await connected(store);
    expect(await on(deps)).toBe("on");
    expect(await on(deps)).toBe("on");
    expect(record).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the box not ticked", "unticked", {}, { agreed: false }],
    ["the switch off", "disabled", { enabled: false }, {}],
    ["draft consent words", "copy_not_approved", { allowDraftCopy: false }, {}],
    ["a plan without Google", "plan", { planOf: async () => ({ state: "active" as const, tier: null }) }, {}],
    ["a class that is not a connect permission", "unavailable", {}, { permission: "reviews" }],
    ["no store", "unavailable", { store: null }, {}],
  ])("refuses with %s", async (_name, outcome, depsPatch, argsPatch) => {
    const { store, record, deps } = setup();
    await connected(store);
    expect(await on({ ...deps, ...depsPatch } as PermissionOnDeps, argsPatch)).toBe(outcome);
    expect(record).not.toHaveBeenCalled();
  });

  it("refuses another tenant: one owner's connection never lets a second turn anything on", async () => {
    const { store, record, deps } = setup();
    await connected(store, "other-roofing", "1111111111");
    expect(await on(deps)).toBe("not_connected");
    expect(record).not.toHaveBeenCalled();
    expect(await store.activeGrant("other-roofing", "profile_info")).toBeNull();
  });

  it("refuses a revoked connection and a removal in progress", async () => {
    const revoked = setup();
    await revoked.store.revokeConnection((await connected(revoked.store)).id, NOW);
    expect(await on(revoked.deps)).toBe("not_connected");
    expect(revoked.record).not.toHaveBeenCalled();

    const removing = setup();
    await connected(removing.store);
    await removing.store.updateInvite((await removing.store.latestInvite(SLUG))!.id, { removeRequestedAt: NOW });
    expect(await on(removing.deps)).toBe("not_connected");
    expect(removing.record).not.toHaveBeenCalled();
  });

  it("a disconnect landing during the write leaves no live grant", async () => {
    const { store, deps } = setup();
    const connection = await connected(store);
    const record = async (row: NewGrant) => {
      await store.grant(row);
      await store.revokeConnection(connection.id, NOW);
    };
    expect(await on({ ...deps, record })).toBe("not_connected");
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
  });
});

describe("permissionOnView", () => {
  it("offers only what is off, with the approved words", async () => {
    const { store, deps } = setup();
    await connected(store);
    expect((await permissionOnView(SLUG, deps))!.off).toEqual([
      { permission: "profile_info", words: GBP_CONSENT_WORDING.profile_info },
      { permission: "site_reviews", words: GBP_CONSENT_WORDING.site_reviews },
    ]);
    await on(deps);
    expect((await permissionOnView(SLUG, deps))!.off.map((p) => p.permission)).toEqual(["site_reviews"]);
  });

  it.each([
    ["the switch off", { enabled: false }],
    ["draft consent words", { allowDraftCopy: false }],
    ["a plan without Google", { planOf: async () => ({ state: "active" as const, tier: null }) }],
  ])("is null with %s", async (_name, patch) => {
    const { store, deps } = setup();
    await connected(store);
    expect(await permissionOnView(SLUG, { ...deps, ...patch })).toBeNull();
  });

  it("is null without a connection", async () => {
    expect(await permissionOnView(SLUG, setup().deps)).toBeNull();
  });
});

describe("site reviews and health practices", () => {
  type PackCase = [name: string, packOf: PermissionOnDeps["packOf"]];
  const unreadable: PackCase[] = [
    ["no business type", async () => null],
    ["a failed read", async () => Promise.reject(new Error("db"))],
  ];
  const refused: PackCase[] = [["a health practice", async () => "medical_dental"], ...unreadable];

  it.each(refused)("does not offer site reviews with %s, and still offers profile changes", async (_name, packOf) => {
    const { store, deps } = setup({ packOf });
    await connected(store);
    expect((await permissionOnView(SLUG, deps))!.off.map((p) => p.permission)).toEqual(["profile_info"]);
  });

  it.each(refused)("refuses a hand-made site reviews request with %s and writes no grant", async (_name, packOf) => {
    const { store, record, deps } = setup({ packOf });
    await connected(store);
    expect(await on(deps, { permission: "site_reviews" })).toBe("health");
    expect(record).not.toHaveBeenCalled();
    expect(await store.activeGrant(SLUG, "site_reviews")).toBeNull();
    expect(await on(deps, { permission: "profile_info" })).toBe("on");
  });

  it("offers and records both for a normal business", async () => {
    const { store, deps } = setup();
    await connected(store);
    expect((await permissionOnView(SLUG, deps))!.off.map((p) => p.permission)).toEqual(["profile_info", "site_reviews"]);
    expect(await on(deps, { permission: "site_reviews" })).toBe("on");
    expect((await permissionOnView(SLUG, deps))!.on).toEqual(["site_reviews"]);
  });
});
