import { describe, expect, it } from "vitest";
import { memoryDriftItemStore, runDriftCheck, type DriftRunDeps } from "./drift";
import { planIdOf, previewProfileSync } from "./sync";
import { connectedManager, REF, SLUG } from "./testing";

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
    const p = await previewProfileSync({ connection, facts: facts(), confirmed }, { enabled: true, store, gbp });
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

  it("skips tenants not on Command, with no inputs, revoked, or without the profile_info grant", async () => {
    for (const tier of ["growth", null] as const) {
      const { deps, items, gbp } = await setup({ tier });
      expect(await runDriftCheck(deps)).toMatchObject({ checked: 0, opened: 0, skipped: 1 });
      expect(items.all()).toEqual([]);
      expect(gbp.writes).toEqual([]);
    }
    const none = await setup({ inputs: false });
    expect(await runDriftCheck(none.deps)).toMatchObject({ checked: 0, skipped: 1 });

    const noGrant = await connectedManager({ now: NOW, classes: ["site_reviews"] });
    const items = memoryDriftItemStore();
    const r = await runDriftCheck({
      enabled: true, store: noGrant.store, gbp: noGrant.gbp, items,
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
