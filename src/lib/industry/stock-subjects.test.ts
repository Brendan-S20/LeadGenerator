import { describe, expect, it } from "vitest";
import { PACK_IDS, type PackId } from "./packs";
import {
  STOCK_SUBJECTS,
  UNIVERSAL_BARRED_TERMS,
  eligibleStockSubjects,
  isAllowlistedStockQuery,
  stockSubject,
  stockSubjectsFor,
} from "./stock-subjects";

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z]+/).filter(Boolean);

function barredWordsIn(text: string, barred: readonly string[]): string[] {
  const set = new Set(barred);
  return words(text).filter((w) => set.has(w));
}

/**
 * Words in a query or alt that name no thing in the frame: articles and
 * prepositions, colours and other adjectives, times of day, and photo framing
 * words. Everything else in a query or alt must be a frame noun. Listing a
 * word here only stops the test requiring it; a subject may still carry it
 * (golden hour carries "light").
 */
const NOT_FRAME_WORDS = new Set([
  "a", "an", "the", "of", "in", "on", "at", "by", "from", "through", "across", "against",
  "below", "with", "seen", "lit", "close", "up", "closeup", "macro", "texture", "pattern",
  "surface", "edge", "focus", "out", "plain", "soft", "calm", "gentle", "open", "dark", "pale",
  "pastel", "golden", "warm", "white", "blue", "grey", "green", "brown", "light", "late",
  "afternoon", "hour", "night", "overcast", "wet", "curled", "corrugated", "brushed",
  "cumulus", "hex",
]);

describe("stock subject allowlists (INV-29 bounds 2 to 4, ADR-0020 decision 2)", () => {
  it.each(PACK_IDS)("%s carries between four and eight subjects, ids and queries unique", (id) => {
    const subjects = stockSubjectsFor(id);
    // Short on purpose: the operator review is the last line, not the first.
    expect(subjects.length).toBeGreaterThanOrEqual(4);
    expect(subjects.length).toBeLessThanOrEqual(8);
    expect(new Set(subjects.map((s) => s.id)).size).toBe(subjects.length);
    expect(new Set(subjects.map((s) => s.query)).size).toBe(subjects.length);
    for (const s of subjects) expect(s.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it.each(PACK_IDS)("%s leaves at least three subjects eligible for the live atmosphere kind", (id) => {
    expect(eligibleStockSubjects(id, "atmosphere").length).toBeGreaterThanOrEqual(3);
  });

  it.each(PACK_IDS)("%s marks every ineligible subject as deferred with a reason, and no eligible one", (id) => {
    for (const s of stockSubjectsFor(id)) {
      if (s.eligibleKinds.length === 0) {
        expect(s.deferred?.kind).toBe("backdrop");
        expect(s.deferred?.reason.length ?? 0).toBeGreaterThan(20);
      } else {
        expect(s.deferred).toBeUndefined();
      }
    }
  });

  it.each(PACK_IDS)("%s searches landscape only, in plain lowercase words, two to five of them", (id) => {
    for (const s of stockSubjectsFor(id)) {
      expect(s.orientation).toBe("landscape");
      expect(s.query).toMatch(/^[a-z]+( [a-z]+){1,4}$/);
    }
  });

  it.each(PACK_IDS)("%s approves no query or alt containing a universally barred word", (id) => {
    for (const s of stockSubjectsFor(id)) {
      expect(barredWordsIn(s.query, UNIVERSAL_BARRED_TERMS), `${id} query "${s.query}"`).toEqual([]);
      expect(barredWordsIn(s.alt, UNIVERSAL_BARRED_TERMS), `${id} alt "${s.alt}"`).toEqual([]);
    }
  });

  it.each(PACK_IDS)("%s approves no query or alt containing its own barred word", (id) => {
    const barred = STOCK_SUBJECTS[id].barredTerms;
    expect(barred.length).toBeGreaterThan(0);
    for (const s of stockSubjectsFor(id)) {
      expect(barredWordsIn(s.query, barred), `${id} query "${s.query}"`).toEqual([]);
      expect(barredWordsIn(s.alt, barred), `${id} alt "${s.alt}"`).toEqual([]);
    }
  });

  it.each(PACK_IDS)("%s writes alt as one short plain sentence about the frame", (id) => {
    for (const s of stockSubjectsFor(id)) {
      expect(s.alt.length).toBeGreaterThanOrEqual(10);
      expect(s.alt.length).toBeLessThanOrEqual(80);
      expect(s.alt).toMatch(/^[A-Z][A-Za-z ,-]*\.$/);
      // Screen readers already announce an image; "photo of" is noise.
      expect(s.alt.toLowerCase()).not.toMatch(/\b(photo|image|picture) of\b/);
    }
  });

  it.each(PACK_IDS)("%s gives every subject a reason it passes and what the reviewer still refuses", (id) => {
    for (const s of stockSubjectsFor(id)) {
      expect(s.passes.length).toBeGreaterThan(20);
      expect(s.rejectIf.length).toBeGreaterThan(20);
    }
  });

  it.each(PACK_IDS)("%s records at least three rejected near misses, none of them approved", (id) => {
    const { rejected, subjects } = STOCK_SUBJECTS[id];
    expect(rejected.length).toBeGreaterThanOrEqual(3);
    const approved = new Set(subjects.map((s) => s.query));
    for (const r of rejected) {
      expect(approved.has(r.query)).toBe(false);
      expect(r.reason.length).toBeGreaterThan(20);
    }
  });

  it("holds no em dash in any string", () => {
    // Built from its code point so this file does not trip the style gate itself.
    const emDash = String.fromCharCode(8212);
    expect(JSON.stringify(STOCK_SUBJECTS)).not.toContain(emDash);
  });

  it("accepts only an exact allowlisted query for the same pack", () => {
    expect(isAllowlistedStockQuery("trades_emergency", "storm clouds")).toBe(true);
    // Barred on replacement for the storm-chaser register, allowed on emergency.
    expect(isAllowlistedStockQuery("trades_replacement", "storm clouds")).toBe(false);
    // Interpolation is refused: a town in the query reads as the business's location.
    expect(isAllowlistedStockQuery("trades_emergency", "storm clouds royal oak")).toBe(false);
    expect(isAllowlistedStockQuery("trades_emergency", "Storm clouds")).toBe(false);
  });

  it("looks a subject up by pack and id, and never across packs", () => {
    expect(stockSubject("auto_marine", "wet-asphalt")?.query).toBe("wet asphalt texture");
    expect(stockSubject("showroom_retail", "wet-asphalt")).toBeUndefined();
  });

  it("keeps deferred subjects out of the live kind", () => {
    const eligible = eligibleStockSubjects("trades_replacement", "atmosphere").map((s) => s.id);
    expect(eligible).not.toContain("graph-paper");
    expect(stockSubject("trades_replacement", "graph-paper")?.deferred?.kind).toBe("backdrop");
  });
});

// The T1 match itself (whole word, case-insensitive, against confirmed service
// names) is the pipeline's and is tested there. This pins the words it reads.
describe("stock subject frame nouns (INV-29 bound 7 ruling, T1)", () => {
  it.each(PACK_IDS)("%s gives every subject at least one frame noun, each a unique lowercase single word", (id) => {
    for (const s of stockSubjectsFor(id)) {
      expect(s.frameNouns.length, `${id} ${s.id}`).toBeGreaterThan(0);
      expect(new Set(s.frameNouns).size, `${id} ${s.id} repeats a noun`).toBe(s.frameNouns.length);
      for (const noun of s.frameNouns) expect(noun, `${id} ${s.id}`).toMatch(/^[a-z]+$/);
    }
  });

  it.each(PACK_IDS)("%s carries every thing its query and alt name as a frame noun", (id) => {
    for (const s of stockSubjectsFor(id)) {
      const nouns = new Set(s.frameNouns);
      const missing = [...words(s.query), ...words(s.alt)].filter((w) => !NOT_FRAME_WORDS.has(w) && !nouns.has(w));
      expect(missing, `${id} ${s.id}`).toEqual([]);
    }
  });

  const nounsOf = (pack: PackId, subjectId: string): readonly string[] =>
    stockSubject(pack, subjectId)?.frameNouns ?? [];

  it("carries the nouns the ruling and the rejected lists reason about", () => {
    // Glass that reads as a window install or a windshield.
    expect(nounsOf("trades_emergency", "rain-on-glass")).toEqual(
      expect.arrayContaining(["glass", "window", "windows", "windshield", "water"]),
    );
    // A storm sky is a roofer's before; both trade forms are listed.
    expect(nounsOf("trades_emergency", "storm-clouds")).toEqual(
      expect.arrayContaining(["storm", "roof", "roofing", "hail"]),
    );
    // Brushed metal reads as ductwork or an appliance face.
    expect(nounsOf("trades_emergency", "brushed-steel")).toEqual(
      expect.arrayContaining(["steel", "ductwork", "appliance", "sink"]),
    );
    // Wood grain can be a floor, a deck or a desk; compounds are listed apart.
    for (const [pack, subjectId] of [["professional_b2b", "walnut-wood"], ["medical_dental", "oak-wood"]] as const) {
      expect(nounsOf(pack, subjectId)).toEqual(
        expect.arrayContaining(["wood", "hardwood", "floor", "flooring", "deck", "decking", "cabinet"]),
      );
    }
    // Wet blacktop is a paver's finished driveway.
    expect(nounsOf("auto_marine", "wet-asphalt")).toEqual(expect.arrayContaining(["asphalt", "driveway", "paving"]));
    // Clear still water is a pool service's result and reads as a marina.
    expect(nounsOf("auto_marine", "calm-lake")).toEqual(expect.arrayContaining(["water", "pool", "marina"]));
    // Whole-word "sky" does not reach "skylight".
    expect(nounsOf("trades_replacement", "cumulus-sky")).toEqual(expect.arrayContaining(["sky", "skylight"]));
  });

  it("leaves out times of day, which name no thing in frame", () => {
    expect(nounsOf("trades_emergency", "night-sky-clouds")).not.toContain("night");
    expect(nounsOf("showroom_retail", "golden-hour-sky")).not.toContain("hour");
  });
});
