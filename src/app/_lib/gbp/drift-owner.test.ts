import { describe, expect, it, vi } from "vitest";
import { testFingerprint } from "@/app/_lib/gbp/testing";
import { memoryDriftItemStore, runDriftCheck, type DriftRunDeps } from "./drift";
import type { DriftDecideDeps } from "./drift-decide";
import { decideDriftForOwner } from "./drift-owner";
import { connectedManager, SLUG, noticeReady } from "./testing";

/** Issue #64 slice 64-B: the owner click that finally calls approveDriftItem. Fakes only; nothing reaches Google. */

const NOW = new Date("2026-12-11T07:47:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };

async function setup(enabled: boolean) {
  const { store, gbp } = await connectedManager({ now: NOW });
  const items = memoryDriftItemStore();
  const notified: unknown[] = [];
  const deps: DriftRunDeps & DriftDecideDeps = {
    enabled: true, noticeReady,
    store,
    gbp,
    now: () => NOW,
    items,
    fingerprint: testFingerprint,
    connections: async () => store.connections(SLUG),
    tierOf: async () => "command",
    inputsOf: async () => ({ facts: { phone: "313-555-0142", hours, serviceArea: [], services: [] }, confirmed: new Set(["phone", "hours"]) }),
    notify: async (w) => void notified.push(w),
  };
  await runDriftCheck(deps);
  return { deps: { ...deps, enabled }, item: items.all()[0]!, items, notified };
}

describe("decideDriftForOwner", () => {
  it("approve writes through approveDriftItem and queues the 48-hour notice", async () => {
    const { deps, item, notified } = await setup(true);
    const r = await decideDriftForOwner(SLUG, item.id, "approve", () => deps);
    expect(r).toMatchObject({ status: "approved" });
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ slug: SLUG });
  });

  it("dismiss writes nothing and queues nothing", async () => {
    const { deps, item, notified } = await setup(true);
    expect(await decideDriftForOwner(SLUG, item.id, "dismiss", () => deps)).toEqual({ status: "dismissed" });
    expect(notified).toEqual([]);
  });

  it("with GBP_ENABLED off it answers disabled and queues nothing", async () => {
    const { deps, item, notified, items } = await setup(false);
    expect(await decideDriftForOwner(SLUG, item.id, "approve", () => deps)).toEqual({ status: "disabled" });
    expect(await decideDriftForOwner(SLUG, item.id, "dismiss", () => deps)).toEqual({ status: "disabled" });
    expect(notified).toEqual([]);
    expect(items.all()[0]!.state).toBe("open");
  });

  it("another tenant's slug changes nothing", async () => {
    const { deps, item, notified } = await setup(true);
    expect(await decideDriftForOwner("someone-else", item.id, "approve", () => deps)).toEqual({ status: "not_open" });
    expect(notified).toEqual([]);
  });

  it("a bad id or an unknown decision is unavailable and builds no deps", async () => {
    const build = vi.fn(() => null);
    expect(await decideDriftForOwner(SLUG, "not-a-uuid", "approve", build)).toEqual({ status: "unavailable" });
    expect(await decideDriftForOwner(SLUG, "11111111-1111-4111-8111-111111111111", "delete", build)).toEqual({ status: "unavailable" });
    expect(build).not.toHaveBeenCalled();
    expect(await decideDriftForOwner(SLUG, "11111111-1111-4111-8111-111111111111", "approve", build)).toEqual({ status: "unavailable" });
  });
});
