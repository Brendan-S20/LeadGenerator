import { describe, expect, it, vi } from "vitest";
import { testFingerprint, tradesPack } from "@/app/_lib/gbp/testing";
import { answerPath } from "./answer-path";
import { memoryDriftItemStore, runDriftCheck, type DriftRunDeps } from "./drift";
import type { DriftDecideDeps } from "./drift-decide";
import { decideDriftForOwner } from "./drift-owner";
import { liveProofFor } from "./live-proof";
import { ownerControlsView, type OwnerControlsDeps } from "./owner-controls";
import { turnOffPermission } from "./permission-off";
import { syncReviews } from "./sync";
import { PROFILE_SYNC_ACTION } from "./store";
import { connectedManager, REF, SLUG } from "./testing";

/** Issue #64: the change questions list and the off switches. Fakes only; nothing reaches Google. */

const NOW = new Date("2026-12-23T15:00:00Z");
const OTHER = "someone-else";
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const command = async () => ({ state: "active", tier: "command" }) as const;

async function setup(tier: "command" | "growth" = "command") {
  const { store, gbp, connection } = await connectedManager({ now: NOW });
  const items = memoryDriftItemStore();
  const deps: DriftRunDeps & DriftDecideDeps = {
    enabled: true,
    store,
    gbp,
    now: () => NOW,
    items,
    fingerprint: testFingerprint,
    connections: async () => store.connections(SLUG),
    tierOf: async () => "command",
    inputsOf: async () => ({ facts: { phone: "313-555-0142", hours, serviceArea: [], services: [] }, confirmed: new Set(["phone", "hours"]) }),
    notify: async () => {},
  };
  // The write guard in PR #943 asks whether the owner notice can be sent; here it can.
  Object.assign(deps, { noticeReady: async () => true });
  await runDriftCheck(deps);
  const view: OwnerControlsDeps = { enabled: true, packOf: tradesPack, store, items: () => items, planOf: tier === "command" ? command : async () => ({ state: "active", tier }) };
  return { store, gbp, connection, items, deps, view, item: items.all()[0]! };
}

describe("ownerControlsView", () => {
  it("lists the tenant's open item with our values only", async () => {
    const { view, item } = await setup();
    const v = (await ownerControlsView(SLUG, view))!;
    expect(v.on.map((p) => p.permission)).toEqual(["profile_info", "site_reviews"]);
    expect(v.canApprove).toBe(true);
    expect(v.questions).toHaveLength(1);
    expect(v.questions[0]!.id).toBe(item.id);
    expect(v.questions[0]!.changes).toEqual(item.changes.map((c) => ({ field: c.field, label: expect.any(String), after: c.after })));
    // Google's old value (the fake's Friday close) is nowhere in the view.
    expect(JSON.stringify(v.questions)).not.toContain("8:00-17:00, fri 8:00-17:00");
    for (const c of v.questions[0]!.changes) expect(Object.keys(c).sort()).toEqual(["after", "field", "label"]);
  });

  it("another tenant sees none of it", async () => {
    const { view } = await setup();
    expect(await ownerControlsView(OTHER, view)).toEqual({ on: [], offOnly: [], questions: [], canApprove: false, answered: false });
  });

  it("a plan that cannot write lists the question without approve", async () => {
    const { view } = await setup();
    const v = (await ownerControlsView(SLUG, { ...view, planOf: async () => ({ state: "active", tier: "foundation" }) }))!;
    expect(v.questions).toHaveLength(1);
    expect(v.canApprove).toBe(false);
  });

  it("lets Growth answer yes: its consent promises the question", async () => {
    const { view } = await setup("growth");
    expect((await ownerControlsView(SLUG, view))!.canApprove).toBe(true);
  });

  it("with the switch off, lists what is on and reads no questions", async () => {
    const { view } = await setup();
    const items = vi.fn(() => null);
    for (const deps of [{ ...view, enabled: false, items }, { store: view.store, items, planOf: command, packOf: tradesPack }]) {
      const v = (await ownerControlsView(SLUG, deps))!;
      expect(v.on.map((p) => p.permission)).toEqual(["profile_info", "site_reviews"]);
      expect(v.questions).toEqual([]);
      expect(v.canApprove).toBe(false);
    }
    expect(items).not.toHaveBeenCalled();
  });

  it("with the switch off, is null for an owner who never connected", async () => {
    const { view } = await setup();
    expect(await ownerControlsView(OTHER, { ...view, enabled: false })).toBeNull();
  });

  it("keeps the off switches when the questions cannot be read", async () => {
    const { view, items } = await setup();
    const broken = { ...items, openFor: async () => Promise.reject(new Error("no table")) };
    const v = (await ownerControlsView(SLUG, { ...view, items: () => broken }))!;
    expect(v.on).toHaveLength(2);
    expect(v.questions).toEqual([]);
  });
});

describe("answering a listed item", () => {
  it.each(["approve", "dismiss"] as const)("%s takes it off the list", async (decision) => {
    const { view, deps, item, gbp } = await setup();
    const r = await decideDriftForOwner(SLUG, item.id, decision, () => deps);
    expect(r.status).toBe(decision === "approve" ? "approved" : "dismissed");
    expect(gbp.writes.length).toBe(decision === "approve" ? 1 : 0);
    expect((await ownerControlsView(SLUG, view))!.questions).toEqual([]);
    expect(answerPath(r.status)).toBe("/account?tab=site&gbp_q=saved#gbp-changes");
  });

  it.each(["approve", "dismiss"] as const)("another tenant's %s is refused", async (decision) => {
    const { view, deps, item, gbp } = await setup();
    expect(await decideDriftForOwner(OTHER, item.id, decision, () => deps)).toEqual({ status: "not_open" });
    expect(gbp.writes).toEqual([]);
    expect((await ownerControlsView(SLUG, view))!.questions).toHaveLength(1);
  });
});

describe("turnOffPermission", () => {
  it("profile changes off: the question goes, no further write runs, website reviews stay on", async () => {
    const { store, gbp, view, deps, item, connection } = await setup();
    expect(await turnOffPermission(SLUG, "profile_info", { enabled: true, store, now: () => NOW })).toBe("off");
    const v = (await ownerControlsView(SLUG, view))!;
    expect(v.on.map((p) => p.permission)).toEqual(["site_reviews"]);
    expect(v.questions).toEqual([]);
    expect((await decideDriftForOwner(SLUG, item.id, "approve", () => deps)).status).not.toBe("approved");
    expect(gbp.writes).toEqual([]);
    // The connection itself is untouched: this is not a disconnect.
    expect((await store.connections(SLUG)).find((c) => c.id === connection.id)!.revokedAt).toBeFalsy();
  });

  it("website reviews off: the site stops showing cached reviews and stops syncing them, profile changes stay on", async () => {
    const { store, gbp, view } = await setup();
    const [c] = await store.connections(SLUG);
    await syncReviews(c!, { enabled: true, store, gbp, now: () => NOW });
    const deps = { enabled: true, store, now: NOW, packOf: tradesPack };
    expect(await liveProofFor(SLUG, "growth", deps)).toBeDefined();
    expect(await turnOffPermission(SLUG, "site_reviews", { enabled: true, store, now: () => NOW })).toBe("off");
    expect(await liveProofFor(SLUG, "growth", deps)).toBeUndefined();
    expect((await ownerControlsView(SLUG, view))!.on.map((p) => p.permission)).toEqual(["profile_info"]);
    expect(await store.activeGrant(SLUG, "profile_info")).not.toBeNull();
  });

  it.each(["profile_info", "site_reviews"] as const)("%s: one tenant's switch leaves another tenant's grant on", async (permission) => {
    const { store } = await setup();
    await store.grant({ tenantSlug: OTHER, class: permission, grantedBy: "owner:other", grantedAt: NOW, method: "portal_toggle", evidence: "words" });
    await turnOffPermission(SLUG, permission, { enabled: true, store });
    expect(await store.activeGrant(SLUG, permission)).toBeNull();
    expect(await store.activeGrant(OTHER, permission)).not.toBeNull();
    // And a session for the other tenant cannot reach this one's grants.
    await store.grant({ tenantSlug: SLUG, class: permission, grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "words" });
    await turnOffPermission(OTHER, permission, { enabled: true, store });
    expect(await store.activeGrant(SLUG, permission)).not.toBeNull();
  });

  it("refuses other permissions, and writes nothing without a store", async () => {
    const { store } = await setup();
    const revoke = vi.spyOn(store, "revokeGrants");
    expect(await turnOffPermission(SLUG, "reviews", { enabled: true, store })).toBe("unavailable");
    expect(await turnOffPermission(SLUG, "profile_info", { enabled: true, store: null })).toBe("unavailable");
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe("turning off with the switch off", () => {
  it.each(["profile_info", "site_reviews"] as const)("%s can still be withdrawn", async (permission) => {
    const { store, view } = await setup();
    expect(await turnOffPermission(SLUG, permission, { store, items: null })).toBe("off");
    expect(await store.activeGrant(SLUG, permission)).toBeNull();
    expect((await ownerControlsView(SLUG, { ...view, enabled: false }))!.on.map((p) => p.permission)).not.toContain(permission);
  });

  it("after the last one, the view stays so the result can be shown", async () => {
    const { store, view } = await setup();
    for (const p of ["profile_info", "site_reviews"] as const) await turnOffPermission(SLUG, p, { store, items: null });
    expect(await ownerControlsView(SLUG, { ...view, enabled: false })).toEqual({ on: [], offOnly: [], questions: [], canApprove: false, answered: false });
  });
});

describe("turning website reviews off clears the site's cache", () => {
  it("purges this tenant's pages, after the permission is withdrawn", async () => {
    const { store } = await setup();
    const purgeTag = vi.fn(async () => {
      expect(await store.activeGrant(SLUG, "site_reviews")).toBeNull();
    });
    expect(await turnOffPermission(SLUG, "site_reviews", { enabled: true, store, purgeTag })).toBe("off");
    expect(purgeTag.mock.calls).toEqual([[`tenant:${SLUG}`]]);
  });

  it("a failed purge leaves it off and is logged for ops", async () => {
    const { store } = await setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const purgeTag = async () => Promise.reject(new Error("cdn down"));
    expect(await turnOffPermission(SLUG, "site_reviews", { enabled: true, store, purgeTag })).toBe("off");
    expect(await store.activeGrant(SLUG, "site_reviews")).toBeNull();
    expect(log.mock.calls.map((c) => String(c[0]))).toContain(`tenant cache purge failed for ${SLUG}: cdn down`);
    log.mockRestore();
  });

  it("profile changes off clears nothing", async () => {
    const { store } = await setup();
    const purgeTag = vi.fn(async () => {});
    await turnOffPermission(SLUG, "profile_info", { enabled: true, store, purgeTag });
    expect(purgeTag).not.toHaveBeenCalled();
  });
});

describe("answered: only the question actually answered", () => {
  it.each(["approve", "dismiss"] as const)("is true for the item after %s", async (decision) => {
    const { view, deps, item } = await setup();
    expect((await ownerControlsView(SLUG, view, item.id))!.answered).toBe(false);
    await decideDriftForOwner(SLUG, item.id, decision, () => deps);
    expect((await ownerControlsView(SLUG, view, item.id))!.answered).toBe(true);
  });

  it("is false for no id, a made-up id, and another tenant's", async () => {
    const { store, view, deps, item } = await setup();
    await decideDriftForOwner(SLUG, item.id, "dismiss", () => deps);
    expect((await ownerControlsView(SLUG, view))!.answered).toBe(false);
    expect((await ownerControlsView(SLUG, view, "7b0c2a52-0000-4000-8000-000000000000"))!.answered).toBe(false);
    await store.grant({ tenantSlug: OTHER, class: "profile_info", grantedBy: "owner:other", grantedAt: NOW, method: "portal_toggle", evidence: "words" });
    expect((await ownerControlsView(OTHER, view, item.id))!.answered).toBe(false);
  });
});

describe("website reviews that are not shown are not listed as on", () => {
  it.each([["a health practice", async () => "medical_dental"], ["no business type", async () => null], ["an unreadable type", async () => Promise.reject(new Error("db"))]])("%s: only the off switch is left", async (_, packOf) => {
    const { view } = await setup();
    const v = (await ownerControlsView(SLUG, { ...view, packOf }))!;
    expect(v.on.map((p) => p.permission)).toEqual(["profile_info"]);
    expect(v.offOnly).toEqual(["site_reviews"]);
  });

  it("and it can be withdrawn", async () => {
    const { store, view } = await setup();
    const packOf = async () => "medical_dental";
    await turnOffPermission(SLUG, "site_reviews", { enabled: true, store });
    expect((await ownerControlsView(SLUG, { ...view, packOf }))!.offOnly).toEqual([]);
  });
});

describe("a change that puts back what was confirmed", () => {
  /** Opens the question again after we had written `wrote` to Google and the fake still shows another Friday close. */
  async function after(wrote: (ours: string) => string) {
    const e = await setup();
    const ours = e.item.changes[0]!.after;
    const grant = (await e.store.activeGrant(SLUG, "profile_info"))!;
    await e.store.logAction({ tenantSlug: SLUG, consentGrantId: grant.id, class: "profile_info", action: PROFILE_SYNC_ACTION, target: `locations/${REF.locationId}`, payload: { changes: [{ field: "hours", after: wrote(String(ours)) }] }, performedAt: NOW });
    await e.items.deleteFor(SLUG);
    await runDriftCheck(e.deps);
    return (await ownerControlsView(SLUG, e.view))!.questions[0]!.changes[0]!;
  }

  it("is marked when the value approved is the one we had written there", async () => {
    expect((await after((ours) => ours)).putsBack).toBe(true);
  });

  it("is not marked when the confirmed value has changed since we wrote", async () => {
    const change = await after(() => "Mon 9:00-10:00");
    expect(change.restores).toBe(true);
    expect(change.putsBack).toBeUndefined();
  });

  it("is not marked for a difference we never wrote", async () => {
    const { view } = await setup();
    expect((await ownerControlsView(SLUG, view))!.questions[0]!.changes[0]!.putsBack).toBeUndefined();
  });

  it("keeps the question, unmarked, when what we wrote cannot be read", async () => {
    const { view, store } = await setup();
    vi.spyOn(store, "actions").mockRejectedValue(new Error("db"));
    expect((await ownerControlsView(SLUG, view))!.questions).toHaveLength(1);
  });
});
