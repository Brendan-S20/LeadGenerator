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
import { connectedManager, SLUG } from "./testing";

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
  const view: OwnerControlsDeps = { enabled: true, store, items: () => items, planOf: tier === "command" ? command : async () => ({ state: "active", tier }) };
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
    expect(await ownerControlsView(OTHER, view)).toEqual({ on: [], questions: [], canApprove: false });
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

  it("is null with the flag off, before the store is read", async () => {
    const { view } = await setup();
    const items = vi.fn(() => null);
    expect(await ownerControlsView(SLUG, { ...view, enabled: false, items })).toBeNull();
    expect(await ownerControlsView(SLUG, { store: view.store, items, planOf: command })).toBeNull();
    expect(items).not.toHaveBeenCalled();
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

  it("refuses other permissions and does nothing with the flag off", async () => {
    const { store } = await setup();
    const revoke = vi.spyOn(store, "revokeGrants");
    expect(await turnOffPermission(SLUG, "reviews", { enabled: true, store })).toBe("unavailable");
    expect(await turnOffPermission(SLUG, "profile_info", { store })).toBe("disabled");
    expect(await turnOffPermission(SLUG, "profile_info", { enabled: true, store: null })).toBe("unavailable");
    expect(revoke).not.toHaveBeenCalled();
  });
});
