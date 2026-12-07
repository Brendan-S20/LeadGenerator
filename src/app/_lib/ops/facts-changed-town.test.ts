import { describe, expect, it } from "vitest";
import { removeTownEvidence, saveTownEvidence, type TownEvidenceDeps, type TownEvidenceInput } from "@/app/_lib/accounts/town-evidence";
import { vandenbergFacts } from "@/app/_lib/publish/testing";
import { factsDigest, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import type { OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { composeTownPages } from "@/lib/pipeline/town-pages";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import type { BusinessFacts } from "@/lib/schemas/site";
import { factsChangedGroup } from "./facts-changed";

/** Issue #494: a town entry saved or removed on /account puts the rebuild in the ops queue. */

const SLUG = "vandenberg";
const TOWN = "Grosse Pointe";
const REMOVED = "The owner removed a town entry and the live site still shows that page and its review: Grosse Pointe.";
const UNBUILT = "A saved town entry is not on the live site as written: Grosse Pointe.";

function harness(facts: BusinessFacts = vandenbergFacts(), patch: Partial<TownEvidenceDeps> = {}) {
  const state = { record: { slug: SLUG, facts } as unknown as ProspectRecord };
  const deps: TownEvidenceDeps = {
    loadProspect: async () => state.record,
    saveProspect: async (r) => {
      state.record = r;
    },
    loadPack: async () => "trades_replacement",
    loadTier: async () => "growth",
    store: { insert: async () => [] } as unknown as OwnerEnteredStore,
    ...patch,
  };
  return { deps, state };
}

function input(patch: Partial<TownEvidenceInput> = {}): TownEvidenceInput {
  const e = townEntry(TOWN);
  return { town: TOWN, job: e.job, detail: e.detail, review: e.review.body, author: e.review.author, rating: "5", attested: true, accountId: "acct_1", ...patch };
}

/** A live version built from `facts`: its digest, and the town pages the build composes. */
function servedFrom(facts: BusinessFacts): Pick<ServedSite, "ref" | "generation" | "inputs"> {
  const built = composeTownPages(facts, "growth", "trades_replacement");
  return {
    ref: "v-live-1",
    generation: { finishedAt: "2026-12-01T12:00:00.000Z" } as ServedSite["generation"],
    inputs: { factsSha256: factsDigest(facts), plan: { pages: built.specs }, pages: built.pages } as unknown as StoredSiteInputs,
  };
}

async function rows(live: ReturnType<typeof servedFrom>, facts: () => BusinessFacts) {
  const group = await factsChangedGroup([{ slug: SLUG, businessName: "Vandenberg Roofing" }], async () => live, async () => facts());
  return group.rows;
}

const withEntry = (): BusinessFacts => ({ ...vandenbergFacts(), townEvidence: [townEntry(TOWN)] });

describe("issue #494: town entries and the facts changed, rebuild task", () => {
  it("lists the rebuild after a save, naming the town", async () => {
    const h = harness();
    const live = servedFrom(h.state.record.facts);
    expect(await rows(live, () => h.state.record.facts)).toEqual([]);
    expect(await saveTownEvidence(SLUG, input(), h.deps)).toEqual({ kind: "saved" });
    const [row] = await rows(live, () => h.state.record.facts);
    expect(row?.secondary).toContain(UNBUILT);
    expect(row?.secondary).not.toContain(REMOVED);
  });

  it("lists the rebuild after a removal, and says the page and review are still live", async () => {
    const h = harness(withEntry());
    const live = servedFrom(h.state.record.facts);
    expect(await rows(live, () => h.state.record.facts)).toEqual([]);
    expect(await removeTownEvidence(SLUG, input(), h.deps)).toEqual({ kind: "removed" });
    const [row] = await rows(live, () => h.state.record.facts);
    expect(row?.secondary.startsWith(REMOVED)).toBe(true);
  });

  it("names an edited entry, and clears once a rebuild serves it", async () => {
    const h = harness(withEntry());
    const live = servedFrom(h.state.record.facts);
    const job = "We replaced a torn valley on a brick colonial. The deck under it was dry, so the wood stayed in place.";
    expect(await saveTownEvidence(SLUG, input({ job }), h.deps)).toEqual({ kind: "saved" });
    expect((await rows(live, () => h.state.record.facts))[0]?.secondary).toContain(UNBUILT);
    expect(await rows(servedFrom(h.state.record.facts), () => h.state.record.facts)).toEqual([]);
  });

  it("lists nothing after a refused or failed save, or a failed removal", async () => {
    const refused = harness();
    const failed = harness(vandenbergFacts(), { store: null });
    const removal = harness(withEntry(), {
      saveProspect: async () => {
        throw new Error("write failed");
      },
    });
    const none = servedFrom(vandenbergFacts());
    const kept = servedFrom(withEntry());
    expect((await saveTownEvidence(SLUG, input({ attested: false }), refused.deps)).kind).toBe("error");
    expect((await saveTownEvidence(SLUG, input(), failed.deps)).kind).toBe("error");
    expect((await removeTownEvidence(SLUG, input(), removal.deps)).kind).toBe("error");
    expect(await rows(none, () => refused.state.record.facts)).toEqual([]);
    expect(await rows(none, () => failed.state.record.facts)).toEqual([]);
    expect(await rows(kept, () => removal.state.record.facts)).toEqual([]);
  });
});
