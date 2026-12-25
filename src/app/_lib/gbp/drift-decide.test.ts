import { describe, expect, it, vi } from "vitest";
import { GbpError } from "@/lib/providers/gbp";
import { testFingerprint } from "@/app/_lib/gbp/testing";
import { memoryDriftItemStore, runDriftCheck, type DriftRunDeps } from "./drift";
import { approveDriftItem, dismissDriftItem, type DriftDecideDeps } from "./drift-decide";
import { memoryGbpStore } from "./store";
import { connectedManager, SLUG, noticeReady } from "./testing";

/** Issue #64 slice 64-B: the owner's decision on a drift item, with fakes. Nothing reaches Google. */

const NOW = new Date("2026-12-11T07:47:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const facts = (over: Record<string, unknown> = {}) => ({ phone: "313-555-0142", hours, serviceArea: [], services: [], ...over });
const confirmed = new Set(["phone", "hours"]);

async function setup(opts: { tier?: "command" | "growth"; failLogAction?: () => boolean } = {}) {
  const { store, connection, gbp } = await connectedManager({ now: NOW, store: memoryGbpStore({ failLogAction: opts.failLogAction }) });
  const items = memoryDriftItemStore();
  let current = facts();
  const reads: string[] = [];
  const deps: DriftRunDeps & DriftDecideDeps = {
    enabled: true, noticeReady,
    store,
    gbp,
    now: () => NOW,
    items,
    fingerprint: testFingerprint,
    connections: async () => store.connections(SLUG),
    tierOf: async () => opts.tier ?? "command",
    inputsOf: async () => {
      reads.push("inputs");
      return { facts: current, confirmed };
    },
  };
  await runDriftCheck(deps);
  const item = items.all()[0]!;
  return { store, connection, gbp, items, deps, item, reads, moveFacts: (f: ReturnType<typeof facts>) => (current = f) };
}

describe("approveDriftItem", () => {
  it("writes exactly once with the item's planId, then marks it approved", async () => {
    const { deps, gbp, store, items, item } = await setup();
    const r = await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps);
    expect(r).toMatchObject({ status: "approved" });
    expect(gbp.writes).toHaveLength(1);
    expect(await store.actions(SLUG)).toHaveLength(1);
    expect(items.all()[0]!.state).toBe("approved");
    // A second approval finds nothing open and writes nothing more.
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toEqual({ status: "not_open" });
    expect(gbp.writes).toHaveLength(1);
  });

  it("a plan that moved since the item opened closes it and writes nothing", async () => {
    const { deps, gbp, items, item, moveFacts } = await setup();
    moveFacts(facts({ hours: { ...hours, sat: "9:00-12:00" } }));
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toEqual({ status: "plan_moved" });
    expect(gbp.writes).toEqual([]);
    expect(items.all()[0]!.state).toBe("superseded");
  });

  it("drift that is gone closes the item as plan_moved with no write", async () => {
    const { deps, gbp, items, item } = await setup();
    const gone = { ...deps, inputsOf: async () => ({ facts: facts({ hours: {} }), confirmed: new Set<string>() }) };
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, gone)).toEqual({ status: "plan_moved" });
    expect(gbp.writes).toEqual([]);
    expect(items.all()[0]!.state).toBe("superseded");
  });

  it("another tenant's slug cannot decide the item", async () => {
    const { deps, gbp, items, item } = await setup();
    expect(await approveDriftItem({ tenantSlug: "someone-else", itemId: item.id }, deps)).toEqual({ status: "not_open" });
    expect(await dismissDriftItem({ tenantSlug: "someone-else", itemId: item.id }, deps)).toEqual({ status: "not_open" });
    expect(gbp.writes).toEqual([]);
    expect(items.all()[0]!.state).toBe("open");
  });

  it("an item that is not open cannot be approved", async () => {
    const { deps, gbp, items, item } = await setup();
    await dismissDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps);
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toEqual({ status: "not_open" });
    expect(gbp.writes).toEqual([]);
    expect(items.all()[0]!.state).toBe("dismissed");
  });

  it("refuses without writing when the tier, the inputs or the grant are missing, and leaves the item open", async () => {
    const growth = await setup();
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: growth.item.id }, { ...growth.deps, tierOf: async () => null })).toEqual({ status: "refused", reason: "not_command" });
    const noInputs = await setup();
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: noInputs.item.id }, { ...noInputs.deps, inputsOf: async () => null })).toEqual({ status: "refused", reason: "no_inputs" });
    for (const s of [growth, noInputs]) {
      expect(s.gbp.writes).toEqual([]);
      expect(s.items.all()[0]!.state).toBe("open");
    }
  });

  it("a write that throws leaves the item open", async () => {
    const { deps, gbp, items, item } = await setup();
    gbp.failNext?.("unavailable");
    await expect(approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).rejects.toBeTruthy();
    expect(items.all()[0]!.state).toBe("open");
  });

  it("while the flag is off it answers disabled and reads nothing", async () => {
    const { deps, gbp, items, item, reads } = await setup();
    const off = { ...deps, enabled: false, items: { ...items, openItem: async () => { throw new Error("read"); }, decide: async () => { throw new Error("read"); } } };
    const before = reads.length;
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, off)).toEqual({ status: "disabled" });
    expect(await dismissDriftItem({ tenantSlug: SLUG, itemId: item.id }, off)).toEqual({ status: "disabled" });
    expect(reads.length).toBe(before);
    expect(gbp.writes).toEqual([]);
  });
});

describe("dismissDriftItem", () => {
  it("marks an open item dismissed and writes nothing to Google", async () => {
    const { deps, gbp, store, items, item } = await setup();
    expect(await dismissDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toEqual({ status: "dismissed" });
    expect(items.all()[0]!.state).toBe("dismissed");
    expect(gbp.writes).toEqual([]);
    expect(await store.actions(SLUG)).toEqual([]);
  });
});

describe("an answer after a write whose outcome is not fully on record", () => {
  it("is saved, not called failed, when Google took the change and our log did not", async () => {
    const { deps, gbp, items, item } = await setup({ failLogAction: () => true });
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toEqual({ status: "approved_unlogged" });
    expect(gbp.writes).toHaveLength(1);
    expect(items.all()[0]!.state).toBe("approved");
  });

  it("leave it as it is is not reported saved while a write to that profile is open", async () => {
    const { deps, gbp, items, item } = await setup();
    const update = gbp.updateInfo.bind(gbp);
    vi.spyOn(gbp, "updateInfo").mockImplementationOnce(async (input, opts) => {
      await update(input, opts);
      throw new GbpError("unavailable", "no answer");
    });
    await expect(approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).rejects.toThrow("no answer");
    expect(await dismissDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toEqual({ status: "refused", reason: "unsettled_write" });
    expect(items.all()[0]!.state).toBe("open");
  });
});

describe("one decision per question", () => {
  it("a dismiss that lands while an approval is writing changes nothing", async () => {
    const { deps, gbp, items, item } = await setup();
    const update = gbp.updateInfo.bind(gbp);
    let dismissed: unknown;
    gbp.updateInfo = async (input, opts) => {
      dismissed = await dismissDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps);
      return update(input, opts);
    };
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, deps)).toMatchObject({ status: "approved" });
    expect(dismissed).toEqual({ status: "not_open" });
    expect(items.all()[0]!.state).toBe("approved");
  });

  it("queues the change notice even when the item store fails after the write", async () => {
    const { deps, gbp, items, item } = await setup();
    const notify = vi.fn(async () => {});
    const decide = items.decide.bind(items);
    const failing = { ...items, decide: async (...a: Parameters<typeof decide>) => (gbp.writes.length ? Promise.reject(new Error("db down")) : decide(...a)) };
    expect(await approveDriftItem({ tenantSlug: SLUG, itemId: item.id }, { ...deps, items: failing, notify })).toMatchObject({ status: "approved" });
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
