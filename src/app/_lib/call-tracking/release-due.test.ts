import { describe, expect, it, vi } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { fakeTelephony } from "@/lib/providers/telephony";
import { releaseCanceledNumbers, type ReleaseDueDeps } from "./release-due";
import { MAIN_SID } from "./testing";

const NOW = new Date("2026-12-18T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const canceled = (days: number) => ({ state: "canceled" as const, canceledAt: ago(days) });
const SUB = `AC${"b".repeat(32)}`;

async function world(plans: Record<string, { state: "canceled" | "active"; canceledAt: string | null }>, over: Partial<ReleaseDueDeps> = {}) {
  const store = memoryCallTracking();
  const telephony = fakeTelephony({ account: MAIN_SID });
  let n = 0;
  for (const slug of Object.keys(plans)) {
    const bought = await telephony.purchaseNumber({ e164: `+1616555010${n++}`, voiceUrl: "https://x.test/v", friendlyName: slug } as never);
    await store.saveNumber(slug, { source: "site", e164: bought.e164, providerSid: bought.sid, providerAccount: bought.account, forwardTo: "+16165550199", at: new Date("2026-10-01T00:00:00Z") });
  }
  const deps: ReleaseDueDeps = { store, telephony, mainAccount: MAIN_SID, subscription: async (s) => plans[s]!, graceDays: 30, live: true, now: () => NOW, ...over };
  return { store, telephony, deps };
}

describe("releaseCanceledNumbers (#11)", () => {
  it("releases only numbers of clients canceled past the grace period", async () => {
    const w = await world({ gone: canceled(31), recent: canceled(2), back: { state: "active", canceledAt: null } });
    expect(await releaseCanceledNumbers(["gone", "recent", "back", "nobody"], w.deps)).toEqual({ released: ["gone"], failed: [] });
    expect(w.telephony.released).toHaveLength(1);
    expect(await w.store.activeNumbers("gone")).toEqual([]);
    expect(await w.store.activeNumbers("recent")).toHaveLength(1);
    expect(await w.store.activeNumbers("back")).toHaveLength(1);
    expect(await w.store.allNumbers("gone")).toHaveLength(1);
  });

  it("leaves a subaccount number to #12's teardown", async () => {
    const w = await world({ gone: canceled(60) });
    const row = (await w.store.activeNumbers("gone"))[0]!;
    await w.store.releaseNumber("gone", row.id, NOW);
    await w.store.saveNumber("gone", { source: "site", e164: "+16165550177", providerSid: `PN${"9".repeat(32)}`, providerAccount: SUB, forwardTo: "+16165550199", at: NOW });
    expect(await releaseCanceledNumbers(["gone"], w.deps)).toEqual({ released: [], failed: [] });
    expect(await w.store.activeNumbers("gone")).toHaveLength(1);
  });

  it("carries on past a client that cannot be read, and a rerun finishes the rest", async () => {
    const w = await world({ broken: canceled(40), gone: canceled(40) });
    const sub = vi.fn(async (s: string) => {
      if (s === "broken") throw new Error("down");
      return canceled(40);
    });
    expect(await releaseCanceledNumbers(["broken", "gone"], { ...w.deps, subscription: sub })).toEqual({ released: ["gone"], failed: ["broken"] });
    expect(await releaseCanceledNumbers(["broken", "gone"], { ...w.deps, subscription: sub })).toEqual({ released: [], failed: ["broken"] });
  });

  it("keeps the number live when Twilio refuses the release", async () => {
    const w = await world({ gone: canceled(40) });
    const telephony = { ...w.telephony, releasePurchased: async () => { throw new Error("twilio down"); } };
    expect(await releaseCanceledNumbers(["gone"], { ...w.deps, telephony })).toEqual({ released: [], failed: ["gone"] });
    expect(await w.store.activeNumbers("gone")).toHaveLength(1);
  });

  it("with the flag off, reads nothing and calls no provider", async () => {
    const w = await world({ gone: canceled(400) });
    const store = { activeNumbers: vi.fn(), releaseNumber: vi.fn() } as never;
    const telephony = { releasePurchased: vi.fn(), searchLocalNumbers: vi.fn(), purchaseNumber: vi.fn() };
    const subscription = vi.fn();
    expect(await releaseCanceledNumbers(["gone"], { ...w.deps, store, telephony, subscription, live: false })).toEqual({ released: [], failed: [] });
    // No `live` given: the shipped flag decides, and it is false.
    expect(await releaseCanceledNumbers(["gone"], { ...w.deps, store, telephony, subscription, live: undefined })).toEqual({ released: [], failed: [] });
    for (const fn of [(store as { activeNumbers: unknown }).activeNumbers, (store as { releaseNumber: unknown }).releaseNumber, telephony.releasePurchased, telephony.searchLocalNumbers, telephony.purchaseNumber, subscription]) {
      expect(fn).not.toHaveBeenCalled();
    }
    expect(w.telephony.released).toEqual([]);
    expect(await w.store.activeNumbers("gone")).toHaveLength(1);
  });

  it("does nothing without a main account to match against", async () => {
    const w = await world({ gone: canceled(400) });
    expect(await releaseCanceledNumbers(["gone"], { ...w.deps, mainAccount: null })).toEqual({ released: [], failed: [] });
    expect(w.telephony.released).toEqual([]);
  });
});
