import { describe, expect, it, vi } from "vitest";
import { DbError } from "@/lib/providers/db/errors";
import { fakeGbpProvider } from "@/lib/providers/gbp";
import type { GbpLocation } from "@/lib/providers/types";
import { siteReviewsRefused } from "./health";
import { memoryDriftItemStore, purgeDriftItems, runDriftCheck, type DriftItemStore, type DriftRunDeps } from "./drift";
import { approveDriftItem, type DriftDecideDeps } from "./drift-decide";
import { disconnectManager, recordInviteSent } from "./manager";
import { liveProofFor } from "./live-proof";
import { turnOffPermission } from "./permission-off";
import { gbpSeenFingerprint } from "./seen-key";
import { ownerManagerView } from "./views";
import { memoryGbpStore } from "./store";
import { syncReviews } from "./sync";
import { connectedManager, LOCATION, managerGoogle, noticeReady, REF, SLUG, testFingerprint } from "./testing";

/** PR #949's corrections: the keyed `seen`, how long drift items live, and no website reviews for a health practice. Fakes only. */

const NOW = new Date("2026-12-11T07:47:00Z");
const DAY = 86_400_000;
const SECRET = "test-only-account-link-secret-0123456789";
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const facts = { phone: "313-555-0142", hours, serviceArea: [], services: [] };
const confirmed = new Set(["phone", "hours"]);
const missingTable = () => new DbError("not_found", "no table", { code: "PGRST205" });
const health = async () => "medical_dental";
const notHealth = async () => "trades_replacement";

async function setup() {
  const { store, connection, gbp } = await connectedManager({ now: NOW });
  const items = memoryDriftItemStore();
  const deps: DriftRunDeps & DriftDecideDeps = {
    enabled: true, noticeReady, store, gbp, items,
    now: () => NOW,
    fingerprint: testFingerprint,
    connections: async () => store.connections(SLUG),
    tierOf: async () => "command",
    inputsOf: async () => ({ facts, confirmed }),
  };
  return { store, connection, gbp, items, deps };
}

/** Google answering the location read with `location`. */
const google = (deps: DriftRunDeps & DriftDecideDeps, location: GbpLocation) => ({ ...deps, gbp: { ...fakeGbpProvider(), ...deps.gbp, getLocation: async () => location } });
const openItem = (items: DriftItemStore, openedAt = NOW, locationId: string = REF.locationId) =>
  items.open({ tenantSlug: SLUG, locationId, planId: "a".repeat(64), changes: [{ field: "phone", after: "313-555-0142", seen: "b".repeat(64) }], openedAt });

describe("the keyed `seen`", () => {
  it("needs a usable secret, and is not a plain hash", () => {
    for (const env of [{}, { ACCOUNT_MAGIC_LINK_SECRET: "" }, { ACCOUNT_MAGIC_LINK_SECRET: "short" }]) expect(gbpSeenFingerprint(env)).toBeNull();
    const a = gbpSeenFingerprint({ ACCOUNT_MAGIC_LINK_SECRET: SECRET })!;
    const b = gbpSeenFingerprint({ ACCOUNT_MAGIC_LINK_SECRET: `${SECRET}-other` })!;
    expect(a("x")).toMatch(/^[0-9a-f]{64}$/);
    expect(a("x")).toBe(a("x"));
    expect(a("x")).not.toBe(b("x"));
    expect(a("x")).not.toBe("2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881");
  });

  it("with no key: no drift item, no Google read, and an approval is refused without a write", async () => {
    const { deps, gbp, items } = await setup();
    const read = vi.spyOn(gbp, "getLocation");
    expect(await runDriftCheck({ ...deps, fingerprint: null })).toEqual({ status: "no_key" });
    expect(items.all()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    await runDriftCheck(deps);
    read.mockClear();
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: items.all()[0]!.id }, { ...deps, fingerprint: null })).toEqual({ status: "refused", reason: "no_key" });
    expect(read).not.toHaveBeenCalled();
    expect(gbp.writes).toEqual([]);
  });

  it("Google's value changing between question and approval moves the plan, for a field we never wrote", async () => {
    const { deps, gbp, items } = await setup();
    await runDriftCheck(deps);
    const item = items.all()[0]!;
    expect(item.changes.map((c) => [c.field, c.restores ?? false])).toEqual([["hours", false]]);
    const moved = google(deps, { ...LOCATION, hours: { ...LOCATION.hours, fri: "8:00-12:00" } });
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, moved)).toEqual({ status: "plan_moved" });
    expect(gbp.writes).toEqual([]);
  });

  it("two schedules we cannot read differ from each other and from removed hours", async () => {
    const { deps, items } = await setup();
    const { hours: _unused, ...bare } = LOCATION;
    for (const location of [{ ...bare, unreadableHours: "split-a" }, { ...bare, unreadableHours: "split-b" }, bare]) {
      expect(await runDriftCheck(google(deps, location))).toMatchObject({ opened: 1 });
    }
    const all = items.all();
    expect(new Set(all.map((i) => i.planId)).size).toBe(3);
    expect(new Set(all.map((i) => i.changes[0]!.seen)).size).toBe(3);
    expect(JSON.stringify(all)).not.toContain("split-");
  });
});

describe("how long a drift item lives (INV-6)", () => {
  it("purges items opened more than 29 days ago, and keeps one exactly 29 days old", async () => {
    const items = memoryDriftItemStore();
    await openItem(items, new Date(NOW.getTime() - 29 * DAY - 1), "1");
    const edge = await openItem(items, new Date(NOW.getTime() - 29 * DAY), "2");
    expect(await purgeDriftItems(items, NOW)).toBe(1);
    expect(items.all().map((i) => i.id)).toEqual([edge.id]);
  });

  it("tolerates a missing table and throws every other error", async () => {
    const failing = (error: Error) => ({ ...memoryDriftItemStore(), purgeOpenedBefore: async () => Promise.reject(error) });
    expect(await purgeDriftItems(failing(missingTable()), NOW)).toBe(0);
    await expect(purgeDriftItems(failing(new DbError("conflict", "down", { code: "23505" })), NOW)).rejects.toThrow("down");
  });

  it("disconnect deletes the location's items", async () => {
    const { deps, items, store } = await setup();
    await runDriftCheck(deps);
    await disconnectManager(SLUG, { store, adapters: managerGoogle().adapters, now: () => NOW, items });
    expect(items.all()).toEqual([]);
  });

  it("disconnect still records the removal when the delete fails, then surfaces the error", async () => {
    const { store } = await setup();
    const items = { ...memoryDriftItemStore(), deleteFor: async () => Promise.reject(new Error("delete failed")) };
    await expect(disconnectManager(SLUG, { store, adapters: managerGoogle().adapters, now: () => NOW, items })).rejects.toThrow("delete failed");
    expect((await store.connections(SLUG)).every((c) => c.revokedAt)).toBe(true);
    expect((await store.latestInvite(SLUG))!.removeRequestedAt).toBeTruthy();
  });

  it("turning profile_info off deletes them; turning website reviews off does not", async () => {
    const { store } = await setup();
    const items = memoryDriftItemStore();
    await openItem(items);
    await turnOffPermission(SLUG, "posts", { enabled: true, store, items });
    expect(items.all()).toHaveLength(1);
    expect(await turnOffPermission(SLUG, "profile_info", { enabled: true, store, items })).toBe("off");
    expect(items.all()).toEqual([]);
  });
});

describe("connect: a health practice and unticked boxes", () => {
  const send = (store: ReturnType<typeof memoryGbpStore>, classes: readonly ("profile_info" | "site_reviews")[], packOf: (s: string) => Promise<string | null>) =>
    recordInviteSent({ tenantSlug: SLUG, invitedBy: "owner:acct_owner", classes, allowDraftCopy: true }, { enabled: true, store, now: () => NOW, packOf, items: memoryDriftItemStore() });
  const leftover = (store: ReturnType<typeof memoryGbpStore>, cls: "profile_info" | "site_reviews") =>
    store.grant({ tenantSlug: SLUG, class: cls, grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "earlier" });

  it("does not accept site_reviews from a health practice, and revokes one left from before", async () => {
    const store = memoryGbpStore();
    await leftover(store, "site_reviews");
    expect(await send(store, ["profile_info", "site_reviews"], health)).toMatchObject({ ok: true });
    expect(await store.activeGrant(SLUG, "site_reviews")).toBeNull();
    expect(await store.activeGrant(SLUG, "profile_info")).not.toBeNull();
  });

  it("revokes a grant left over for a box not ticked", async () => {
    const store = memoryGbpStore();
    await leftover(store, "profile_info");
    await send(store, ["site_reviews"], notHealth);
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
    expect(await store.activeGrant(SLUG, "site_reviews")).not.toBeNull();
  });

  it("offers a health practice no website-reviews box, nor when the pack cannot be read", async () => {
    const view = (packOf: (s: string) => Promise<string | null>) =>
      ownerManagerView(SLUG, { enabled: true, store: memoryGbpStore(), inviteEmail: "a@example.test", connectAllowed: true, allowDraftCopy: true, packOf });
    for (const packOf of [health, async () => Promise.reject(new Error("unreadable"))]) {
      const v = await view(packOf);
      if (v.kind !== "ready") throw new Error(v.kind);
      expect(v.classes).not.toContain("site_reviews");
      expect(v.classes).toContain("profile_info");
    }
    expect(await view(notHealth)).not.toHaveProperty("classes");
  });

  it("serves no Google reviews for a health practice, whatever grant it holds", async () => {
    const { store, connection, gbp } = await connectedManager({ classes: ["site_reviews"], now: NOW });
    await syncReviews(connection, { enabled: true, store, gbp, now: () => NOW });
    const deps = { enabled: true, store, now: NOW };
    expect(await liveProofFor(SLUG, "growth", { ...deps, packOf: notHealth })).toBeDefined();
    expect(await liveProofFor(SLUG, "growth", { ...deps, packOf: health })).toBeUndefined();
    expect(await liveProofFor(SLUG, "growth", { ...deps, packOf: async () => Promise.reject(new Error("unreadable")) })).toBeUndefined();
  });
});

describe("a business with no recorded type gets no website reviews (INV-12)", () => {
  it.each([[null], [""]])("refuses %j everywhere the one check is asked", async (pack) => {
    expect(await siteReviewsRefused(SLUG, async () => pack)).toBe(true);
  });
});
