import { describe, expect, it } from "vitest";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import type { OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { vandenbergFacts } from "@/app/_lib/publish/testing";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import type { TierId } from "@/lib/billing/tier-caps";
import { ownerTownView, removeTownEvidence, saveTownEvidence, type TownEvidenceDeps, type TownEvidenceInput } from "./town-evidence";
import { TOWN_ATTEST_LINE } from "./town-evidence-copy";

/** Issue #487: the /account town page step. */

function harness(patch: Partial<TownEvidenceDeps> = {}, tier: TierId | undefined = "growth") {
  const log: string[] = [];
  const state = { record: { slug: "vandenberg", facts: vandenbergFacts() } as unknown as ProspectRecord };
  const rows: unknown[] = [];
  const store = {
    insert: async (_slug: string, input: readonly unknown[]) => {
      log.push("audit");
      rows.push(...input);
      return [];
    },
  } as unknown as OwnerEnteredStore;
  const deps: TownEvidenceDeps = {
    loadProspect: async () => state.record,
    saveProspect: async (r) => {
      log.push("facts");
      state.record = r;
    },
    loadPack: async () => "trades_replacement",
    loadTier: async () => tier,
    store,
    ...patch,
  };
  return { deps, state, log, rows };
}

function input(town: string, patch: Partial<TownEvidenceInput> = {}): TownEvidenceInput {
  const e = townEntry(town);
  return { town, job: e.job, detail: e.detail, review: e.review.body, author: e.review.author, rating: "5", attested: true, accountId: "acct_1", ...patch };
}

describe("the town page step", () => {
  it("offers the first N service area towns of a paid plan, and nothing without one", () => {
    const facts = vandenbergFacts();
    const view = ownerTownView(facts, { state: "active", tier: "foundation" });
    expect(view.kind === "shown" && view.towns.map((t) => t.town)).toEqual(facts.serviceArea.slice(0, 3));
    const growth = ownerTownView(facts, { state: "active", tier: "growth" });
    expect(growth.kind === "shown" && growth.towns).toHaveLength(Math.min(8, facts.serviceArea.length));
    expect(ownerTownView(facts, { state: "claimed", tier: null }).kind).toBe("hidden");
    expect(ownerTownView(facts, { state: "canceled", tier: "growth" }).kind).toBe("hidden");
  });

  it("marks a saved entry that no longer makes a page, because a later entry repeats its words", () => {
    const facts = vandenbergFacts();
    const [a, b] = facts.serviceArea;
    const first = townEntry(a!);
    const second = { ...townEntry(b!), job: first.job, detail: first.detail, review: first.review };
    const view = ownerTownView({ ...facts, townEvidence: [first, second] }, { state: "active", tier: "growth" }, "trades_replacement");
    expect(view.kind === "shown" && view.towns.slice(0, 2).every((t) => typeof t.notPrinted === "string" && t.notPrinted !== "")).toBe(true);
    const fine = ownerTownView({ ...facts, townEvidence: [first] }, { state: "active", tier: "growth" }, "trades_replacement");
    expect(fine.kind === "shown" && fine.towns[0]!.notPrinted).toBeUndefined();
    // No pack on record: no claim either way.
    const none = ownerTownView({ ...facts, townEvidence: [first, second] }, { state: "active", tier: "growth" });
    expect(none.kind === "shown" && none.towns[0]!.notPrinted).toBeUndefined();
  });

  it("a plan that cannot be read saves nothing and says so, rather than holding a Growth owner to Foundation's towns", async () => {
    const h = harness({ loadTier: () => Promise.reject(new Error("subscriptions read timed out")) });
    const result = await saveTownEvidence("vandenberg", input("Grosse Pointe"), h.deps);
    expect(result.kind).toBe("error");
    expect(h.log).toEqual([]);
  });

  it("writes the audit row before the facts, with the words the owner attested to", async () => {
    const h = harness();
    expect(await saveTownEvidence("vandenberg", input("Harper Woods"), h.deps)).toEqual({ kind: "saved" });
    expect(await saveTownEvidence("vandenberg", input("Grosse Pointe"), h.deps)).toEqual({ kind: "saved" });
    expect(h.log).toEqual(["audit", "facts", "audit", "facts"]);
    expect(h.rows[0]).toMatchObject({ field: "townEvidence", actor: "acct_1", attestationWording: TOWN_ATTEST_LINE });
    // Owner order, whatever order they were typed in.
    expect(h.state.record.facts.townEvidence?.map((e) => e.town)).toEqual(["Grosse Pointe", "Harper Woods"]);
  });

  it("saves nothing, and hands the words back, when an entry is refused", async () => {
    const h = harness();
    const refusals: Array<Partial<TownEvidenceInput>> = [
      { job: "Fixed a roof." },
      { rating: "" },
      { attested: false },
      { town: "Detroit" },
      { job: "We finished 900 roofs on these streets and every single one of them was free of charge." },
    ];
    for (const patch of refusals) {
      const result = await saveTownEvidence("vandenberg", input("Grosse Pointe", patch), h.deps);
      expect(result.kind).toBe("error");
      expect(result.kind === "error" && result.values?.detail).toBe(townEntry("Grosse Pointe").detail);
    }
    expect(h.log).toEqual([]);
  });

  it("refuses a town past the plan's cap", async () => {
    const h = harness({}, "foundation");
    expect((await saveTownEvidence("vandenberg", input("Harper Woods"), h.deps)).kind).toBe("error");
    expect(h.log).toEqual([]);
  });

  it("offers 8 towns on Growth and 15 on Command, and refuses the next one on each", async () => {
    const towns = Array.from({ length: 20 }, (_, i) => `Testville ${String.fromCharCode(65 + i)}`);
    const facts = { ...vandenbergFacts(), serviceArea: towns };
    for (const [tier, cap] of [["growth", 8], ["command", 15]] as const) {
      const view = ownerTownView(facts, { state: "active", tier });
      expect(view.kind === "shown" && view.towns.map((t) => t.town)).toEqual(towns.slice(0, cap));
      const h = harness({ loadProspect: async () => ({ slug: "vandenberg", facts } as unknown as ProspectRecord) }, tier);
      expect((await saveTownEvidence("vandenberg", input(towns[cap]!), h.deps)).kind).toBe("error");
      expect(h.log).toEqual([]);
    }
  });

  it("fails closed when the audit row cannot be written", async () => {
    const h = harness({ store: null });
    expect((await saveTownEvidence("vandenberg", input("Grosse Pointe"), h.deps)).kind).toBe("error");
    expect(h.log).toEqual([]);
  });

  it("removes a town's entry, and the facts key with the last one", async () => {
    const h = harness();
    await saveTownEvidence("vandenberg", input("Grosse Pointe"), h.deps);
    expect(await removeTownEvidence("vandenberg", { town: "Grosse Pointe", accountId: "acct_1" }, h.deps)).toEqual({ kind: "removed" });
    expect(h.state.record.facts).not.toHaveProperty("townEvidence");
  });
});
