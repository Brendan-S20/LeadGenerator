import { describe, expect, it, vi } from "vitest";
import { testFingerprint } from "@/app/_lib/gbp/testing";
import { memoryDriftItemStore, runDriftCheck, type DriftRunDeps } from "./drift";
import { approveDriftItem } from "./drift-decide";
import { planIdOf, previewProfileSync } from "./sync";
import { PROFILE_SYNC_ACTION } from "./store";
import { connectedManager, noticeReady, REF, SLUG } from "./testing";

const NOW = new Date("2026-12-11T07:47:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const facts = (over: Record<string, unknown> = {}) => ({ phone: "313-555-0142", hours, serviceArea: [], services: [], ...over });
const confirmed = new Set(["phone", "hours"]);

async function setup(opts: { tier?: "command" | "growth" | null; inputs?: boolean } = {}) {
  const { store, connection, gbp } = await connectedManager({ now: NOW });
  const items = memoryDriftItemStore();
  const deps: DriftRunDeps = {
    enabled: true,
    store,
    gbp,
    now: () => NOW,
    items,
    fingerprint: testFingerprint,
    connections: async () => store.connections(SLUG),
    tierOf: async () => (opts.tier === undefined ? "command" : opts.tier),
    inputsOf: async () => (opts.inputs === false ? null : { facts: facts(), confirmed }),
  };
  return { store, connection, gbp, items, deps };
}

describe("Command drift check (issue #64, 64-B)", () => {
  it("opens one approval item when the profile differs from confirmed facts, and never writes to Google", async () => {
    const { gbp, items, deps, store } = await setup();
    const r = await runDriftCheck(deps);
    expect(r).toEqual({ status: "ran", checked: 1, opened: 1, unchanged: 0, skipped: 0, failed: 0, unread: [] });
    expect(gbp.writes).toEqual([]);
    expect(await store.actions(SLUG)).toEqual([]);
    const [item] = items.all();
    expect(item).toMatchObject({ tenantSlug: SLUG, locationId: REF.locationId, state: "open" });
    expect(item!.changes.map((c) => c.field)).toEqual(["hours"]);
    expect(item!.planId).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the item's planId is 64-A's planIdOf, so syncProfile accepts it as the approved plan", async () => {
    const { connection, gbp, store, items, deps } = await setup();
    await runDriftCheck(deps);
    // The drift check asks with the keyed `seen`, so the approved plan is previewed with it too.
    const restore = { fingerprint: testFingerprint, leave: new Set<string>() };
    const p = await previewProfileSync({ connection, facts: facts(), confirmed, restore }, { enabled: true, store, gbp });
    if (p.status !== "preview") throw new Error(p.status);
    expect(items.all()[0]!.planId).toBe(p.planId);
    expect(p.planId).toBe(planIdOf(p.plan));
    expect(gbp.writes).toEqual([]);
  });

  it("a second run with the same drift opens nothing new; a different plan supersedes the open item", async () => {
    const { items, deps } = await setup();
    await runDriftCheck(deps);
    expect(await runDriftCheck(deps)).toMatchObject({ opened: 0, unchanged: 1 });
    expect(items.all()).toHaveLength(1);
    const changed = { ...deps, inputsOf: async () => ({ facts: facts({ hours: { ...hours, sat: "9:00-12:00" } }), confirmed }) };
    expect(await runDriftCheck(changed)).toMatchObject({ opened: 1 });
    expect(items.all().map((i) => i.state)).toEqual(["superseded", "open"]);
  });

  it("does not reopen a change the owner dismissed; a different change opens", async () => {
    const { items, deps } = await setup();
    await runDriftCheck(deps);
    await items.decide(items.all()[0]!.id, SLUG, "dismissed", NOW);
    expect(await runDriftCheck(deps)).toMatchObject({ opened: 0, unchanged: 1 });
    expect(items.all().map((i) => i.state)).toEqual(["dismissed"]);
    const changed = { ...deps, inputsOf: async () => ({ facts: facts({ hours: { ...hours, sat: "9:00-12:00" } }), confirmed }) };
    expect(await runDriftCheck(changed)).toMatchObject({ opened: 1 });
    expect(items.all().map((i) => i.state)).toEqual(["dismissed", "open"]);
  });

  it("closes the open item when the drift is gone", async () => {
    const { items, deps } = await setup();
    await runDriftCheck(deps);
    const same = { ...deps, inputsOf: async () => ({ facts: facts({ hours: {} }), confirmed: new Set<string>() }) };
    await runDriftCheck(same);
    expect(items.all().map((i) => i.state)).toEqual(["superseded"]);
  });

  it("skips tenants with no paid tier, with no inputs, revoked, or without the profile_info grant", async () => {
    const unpaid = await setup({ tier: null });
    expect(await runDriftCheck(unpaid.deps)).toMatchObject({ checked: 0, opened: 0, skipped: 1 });
    expect(unpaid.items.all()).toEqual([]);
    expect(unpaid.gbp.writes).toEqual([]);
    const none = await setup({ inputs: false });
    expect(await runDriftCheck(none.deps)).toMatchObject({ checked: 0, skipped: 1 });

    const noGrant = await connectedManager({ now: NOW, classes: ["site_reviews"] });
    const items = memoryDriftItemStore();
    const r = await runDriftCheck({
      enabled: true, store: noGrant.store, gbp: noGrant.gbp, items, fingerprint: testFingerprint,
      connections: async () => noGrant.store.connections(SLUG), tierOf: async () => "command", inputsOf: async () => ({ facts: facts(), confirmed }),
    });
    expect(r).toMatchObject({ opened: 0, skipped: 1 });
  });

  it("does not propose a field Google changed or holds a pending update for", async () => {
    const { gbp, deps, items } = await setup();
    gbp.suggest(REF, ["regularHours"]);
    expect(await runDriftCheck(deps)).toMatchObject({ opened: 0, unchanged: 1 });
    expect(items.all()).toEqual([]);
  });

  it("one tenant failing is counted and does not stop the run", async () => {
    const { deps } = await setup();
    const r = await runDriftCheck({ ...deps, inputsOf: async () => { throw new Error("db down"); } });
    expect(r).toMatchObject({ failed: 1, opened: 0 });
  });

  it("an item holds our values only, never Google's", async () => {
    const { items, deps } = await setup();
    await runDriftCheck(deps);
    expect(JSON.stringify(items.all())).not.toContain("Fri 8:00-17:00");
  });

  it("answers disabled with the flag off, before it reads anything", async () => {
    const { deps } = await setup();
    let touched = 0;
    const r = await runDriftCheck({ ...deps, enabled: undefined, connections: async () => { touched++; return []; } });
    expect(r).toEqual({ status: "disabled" });
    expect(touched).toBe(0);
  });
});

describe("a value changed on Google (issue #64)", () => {
  /** We wrote our hours once; then Google's copy moved. */
  async function changed(opts: { tier?: "command" | "growth" } = {}) {
    const e = await setup(opts);
    const grant = await e.store.activeGrant(SLUG, "profile_info");
    const ours = "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-18:00, Sat closed, Sun closed";
    await e.store.logAction({ tenantSlug: SLUG, consentGrantId: grant!.id, class: "profile_info", action: PROFILE_SYNC_ACTION, target: `locations/${REF.locationId}`, payload: { changes: [{ field: "hours", after: ours }] }, performedAt: NOW });
    const googleHours = async (sat: string) => {
      const location = await e.gbp.getLocation(e.connection.ref);
      vi.spyOn(e.gbp, "getLocation").mockResolvedValue({ ...location, hours: { ...hours, sat } as never });
    };
    await googleHours("10:00-11:00");
    const decide = { ...e.deps, noticeReady };
    const open = () => e.items.all().filter((i) => i.state === "open");
    return { ...e, ours, googleHours, decide, open };
  }

  it.each(["command", "growth"] as const)("asks a %s owner to restore our hours, and writes only on approval", async (tier) => {
    const e = await changed({ tier });
    expect(await runDriftCheck(e.deps)).toMatchObject({ opened: 1 });
    expect(e.open()[0]!.changes).toEqual([{ field: "hours", after: e.ours, seen: expect.stringMatching(/^[0-9a-f]{64}$/), restores: true }]);
    expect(e.gbp.writes).toEqual([]);
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: e.open()[0]!.id }, e.decide)).toMatchObject({ status: "approved" });
    expect(e.gbp.writes).toHaveLength(1);
  });

  it("keeps nothing Google showed in the item", async () => {
    const e = await changed();
    await runDriftCheck(e.deps);
    expect(JSON.stringify(e.items.all())).not.toContain("10:00-11:00");
  });

  it("writes nothing when Google's value moved after the question", async () => {
    const e = await changed();
    await runDriftCheck(e.deps);
    const [item] = e.open();
    await e.googleHours("12:00-13:00");
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item!.id }, e.decide)).toEqual({ status: "plan_moved" });
    expect(e.gbp.writes).toEqual([]);
  });

  it("does not ask again about a dismissed difference until Google's value moves", async () => {
    const e = await changed();
    await runDriftCheck(e.deps);
    await e.items.decide(e.open()[0]!.id, SLUG, "dismissed", NOW);
    expect(await runDriftCheck(e.deps)).toMatchObject({ opened: 0 });
    // A new fact of ours is asked about without the dismissed hours.
    const phone = { ...e.deps, inputsOf: async () => ({ facts: facts({ phone: "313-555-0199" }), confirmed }) };
    expect(await runDriftCheck(phone)).toMatchObject({ opened: 1 });
    expect(e.open()[0]!.changes.map((c) => c.field)).toEqual(["phone"]);
    await e.googleHours("12:00-13:00");
    await runDriftCheck(e.deps);
    expect(e.open()[0]!.changes.map((c) => c.field)).toContain("hours");
  });

  it("gives Growth no question about anything else", async () => {
    const e = await setup({ tier: "growth" });
    expect(await runDriftCheck(e.deps)).toMatchObject({ checked: 1, opened: 0 });
    expect(e.items.all()).toEqual([]);
  });

  it("without 0075, a Growth tenant is left out as before and Google is not read", async () => {
    const e = await changed({ tier: "growth" });
    const read = vi.spyOn(e.gbp, "listSuggestedEdits");
    e.items.history = async () => Promise.reject(Object.assign(new Error("no table"), { code: "PGRST205" }));
    expect(await runDriftCheck(e.deps)).toMatchObject({ skipped: 1, failed: 0, checked: 0 });
    expect(read).not.toHaveBeenCalled();
  });

  it("leaves the /account panel's plan as it was", async () => {
    const e = await changed();
    const p = await previewProfileSync({ connection: e.connection, facts: facts(), confirmed }, { enabled: true, store: e.store, gbp: e.gbp });
    expect(p.status === "preview" ? p.plan.changes.map((c) => c.field) : []).not.toContain("hours");
    if (p.status === "refused") throw new Error(p.reason);
    expect(p.plan.skipped).toContainEqual({ field: "hours", reason: "changed_on_google" });
  });
});
