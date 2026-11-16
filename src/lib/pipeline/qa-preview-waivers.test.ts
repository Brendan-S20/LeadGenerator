import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { writeUser, writePageRules } from "@/lib/prompts/site";
import { runQaGate, PREVIEW_TODO_PREFIX, type Finding } from "./qa";
import { ownerTodosFrom, OWNER_TODO_ASK } from "./owner-todos";
import { packLine, requiredHomeSections } from "./plan-shape";

/**
 * Issue #225 (CR #66): the pack's publish requirements no longer block a first
 * preview. On a preview a missing pack `requiredData` field is a warning and
 * an owner to-do, and a required section the record has no data for is
 * waived; on publish both stay blockers, unchanged. Reviews stays required,
 * a state-rule licence stays a blocker, and nothing is invented.
 *
 * The record is the vandenberg-roofing fixture (trades_replacement, Michigan)
 * with its price ranges and gallery taken out, the shape a public-info
 * prospect has: no prices, no job photos.
 */

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const full = JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as Record<string, unknown>;
const { priceRanges: _p, gallery: _g, priceDrivers: _d, ...publicOnly } = full;
const FACTS = BusinessFacts.parse(publicOnly);
const FULL_FACTS = BusinessFacts.parse(full);

const homeJson = JSON.parse(readFileSync(join(FIXTURE, "pages", "home.json"), "utf8")) as { sections: Array<{ kind: string }> };
/** The fixture home page without the sections the record cannot back, as backedPlan leaves it. */
const HOME = SitePage.parse({ ...homeJson, sections: homeJson.sections.filter((s) => s.kind !== "gallery" && s.kind !== "pricing") });

/** The character house rule 6 bans, built from its code point so this file carries none. */
const EM_DASH = String.fromCharCode(0x2014);

const PACK_RULES = new Set(["pack missing-required-data", "pack missing-required-section", "pack required-section-waived"]);
const packFindings = (findings: Finding[]) =>
  findings.filter((f) => PACK_RULES.has(f.rule)).map((f) => `${f.severity} ${f.rule} ${f.rule === "pack missing-required-data" ? f.where : (/"([a-z_]+)" section/.exec(f.detail)?.[1] ?? "")}`).sort();

const gate = (pages: SitePage[], facts: BusinessFacts, surface: "preview" | "publish") => runQaGate(pages, facts, "trades_replacement", undefined, surface).findings;

describe("preview: missing pack data is an owner to-do, not a blocker", () => {
  const findings = gate([HOME], FACTS, "preview");

  it("priceRanges and gallery are warnings, and their sections are waived, not blocked", () => {
    expect(packFindings(findings)).toEqual([
      "warning pack missing-required-data business_facts.gallery",
      "warning pack missing-required-data business_facts.priceRanges",
      "warning pack required-section-waived gallery",
      "warning pack required-section-waived pricing",
    ]);
    for (const f of findings.filter((x) => PACK_RULES.has(x.rule))) expect(f.detail.startsWith(PREVIEW_TODO_PREFIX)).toBe(true);
  });

  it("the waiver says nothing is invented for the section", () => {
    const waived = findings.filter((f) => f.rule === "pack required-section-waived");
    for (const f of waived) expect(f.detail).toContain("Nothing is invented for it.");
  });

  it("the owner to-dos are priceRanges and gallery, in plain words", () => {
    expect(ownerTodosFrom(findings)).toEqual([
      { field: "priceRanges", ask: OWNER_TODO_ASK.priceRanges },
      { field: "gallery", ask: OWNER_TODO_ASK.gallery },
    ]);
  });
});

describe("publish: unchanged, every one of them still blocks", () => {
  it("the same pages and record on publish raise blockers for both fields and both sections, and no waiver", () => {
    expect(packFindings(gate([HOME], FACTS, "publish"))).toEqual([
      "blocker pack missing-required-data business_facts.gallery",
      "blocker pack missing-required-data business_facts.priceRanges",
      "blocker pack missing-required-section gallery",
      "blocker pack missing-required-section pricing",
    ]);
  });

  it("publish raises no owner to-do: the warning only exists on a preview", () => {
    expect(ownerTodosFrom(gate([HOME], FACTS, "publish"))).toEqual([]);
  });
});

describe("what is never waived", () => {
  it("reviews stays required on a preview: a missing reviews section is a writer miss and blocks", () => {
    const noReviews = SitePage.parse({ ...HOME, sections: HOME.sections.filter((s) => s.kind !== "reviews") });
    expect(packFindings(gate([noReviews], FACTS, "preview"))).toContain("blocker pack missing-required-section reviews");
  });

  it("a section the record CAN back is not waived: gallery data on record and no gallery section blocks, even on a preview", () => {
    expect(packFindings(gate([HOME], FULL_FACTS, "preview"))).toEqual([
      "blocker pack missing-required-section gallery",
      "blocker pack missing-required-section pricing",
    ]);
  });

  it("a state-rule licence (Michigan) stays a blocker on a preview", () => {
    const { licenses: _l, ...noLicence } = publicOnly;
    const facts = BusinessFacts.parse(noLicence);
    expect(packFindings(gate([HOME], facts, "preview"))).toContain("blocker pack missing-required-data business_facts.licenses");
    expect(ownerTodosFrom(gate([HOME], facts, "preview")).map((t) => t.field)).not.toContain("licenses");
  });
});

describe("PLAN and WRITE are told the rules (prompt only, no schema change)", () => {
  it("requiredHomeSections splits what the record can back from what waits for the owner", () => {
    const { write, waiting } = requiredHomeSections("trades_replacement", FACTS);
    expect(write).toEqual(["hero", "trust_bar", "reviews", "process", "service_area"]);
    expect(waiting.map((w) => w.kind)).toEqual(["gallery", "pricing"]);
    expect(requiredHomeSections("trades_replacement", FULL_FACTS).waiting).toEqual([]);
  });

  it("issue #66: with the owner's gallery pairs, a gallery the record cannot back is served, not waiting, and never written", () => {
    const withPairs = requiredHomeSections("trades_replacement", FACTS, { ownerGalleryPairs: true });
    expect(withPairs.served).toEqual(["gallery"]);
    expect(withPairs.waiting.map((w) => w.kind)).toEqual(["pricing"]);
    expect(withPairs.write).toEqual(["hero", "trust_bar", "reviews", "process", "service_area"]);
    // Foundation, or an owner with no pairs, passes nothing (or false) and is unchanged.
    for (const opts of [undefined, {}, { ownerGalleryPairs: false }]) {
      const r = requiredHomeSections("trades_replacement", FACTS, opts);
      expect(r.served).toEqual([]);
      expect(r.waiting.map((w) => w.kind)).toEqual(["gallery", "pricing"]);
    }
    // A record that carries gallery jobs writes the section, pairs or not.
    expect(requiredHomeSections("trades_replacement", FULL_FACTS, { ownerGalleryPairs: true }).served).toEqual([]);
    expect(requiredHomeSections("trades_replacement", FULL_FACTS, { ownerGalleryPairs: true }).write).toContain("gallery");

    const line = packLine("trades_replacement", FACTS, { ownerGalleryPairs: true });
    expect(line).toContain("LEFT OUT UNTIL THE OWNER ADDS THE DATA: pricing (no priceRanges or diagnosticFee on record).");
    expect(line).toContain("ADDED WHEN THE PAGE IS SERVED, FROM THE OWNER'S OWN PHOTO PAIRS: gallery. Do not plan these sections; nothing is written for them.");
    expect(line).not.toContain(EM_DASH);
    expect(packLine("trades_replacement", FACTS, {})).toBe(packLine("trades_replacement", FACTS));
    expect(packLine("trades_replacement", FACTS)).not.toContain("ADDED WHEN THE PAGE IS SERVED");
  });

  it("the pinned PLAN line names the required home sections, the waiting ones, and the service-page FAQ", () => {
    const line = packLine("trades_replacement", FACTS);
    expect(line).toContain('Set "pack" to exactly "trades_replacement"');
    expect(line).toContain("HOME PAGE SECTIONS THIS PACK REQUIRES: hero, trust_bar, reviews, process, service_area.");
    expect(line).toContain("LEFT OUT UNTIL THE OWNER ADDS THE DATA: gallery (no gallery on record), pricing (no priceRanges or diagnosticFee on record).");
    expect(line).toContain('includes an "faq" section');
    expect(line).not.toContain(EM_DASH);
    // Without facts, the line is exactly the earlier pack pin.
    expect(packLine("trades_replacement")).toBe('\n\nINDUSTRY PACK\nThis business\'s pack is fixed by its tenant record: trades_replacement. Set "pack" to exactly "trades_replacement".');
  });

  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "ironwood",
    pack: "trades_replacement",
    pages: [
      { path: "/", title: "Home", navLabel: "Home", purpose: "Calls", sections: ["hero", "trust_bar", "reviews", "process", "service_area"] },
      { path: "/roof-repair", title: "Roof repair", navLabel: "Repair", purpose: "Repair calls", sections: ["hero", "services", "faq", "cta"] },
    ],
  });

  it("WRITE contract 2 gets the section, home length and service-page rules", () => {
    const home = writeUser(FACTS, plan, plan.pages[0]!, 2);
    expect(home).toContain("WRITE EVERY SECTION IN SECTIONS");
    expect(home).toContain("HOME PAGE LENGTH: the whole page, every heading, line and item counted, is 275 to 745 words. Under 275 fails. Aim for 500.");
    const service = writeUser(FACTS, plan, plan.pages[1]!, 2);
    expect(service).toContain('the first section carries a "takeaways" list');
    expect(service).toContain('at least one of them has "honest": true');
    expect(service).not.toContain("HOME PAGE LENGTH");
    for (const text of [home, service]) expect(text).not.toContain(EM_DASH);
  });

  it("WRITE contract 1, the recorded fixture prompt, is byte for byte unchanged", () => {
    for (const spec of plan.pages) {
      const one = writeUser(FACTS, plan, spec, 1);
      expect(one).not.toContain("WRITE EVERY SECTION IN SECTIONS");
      expect(one).not.toContain("SERVICE PAGE RULES");
      expect(one).toBe(writeUser(FACTS, plan, spec));
    }
  });

  it("a service page with no faq in its plan is not told to write one it cannot", () => {
    const rules = writePageRules({ path: "/gutters", title: "Gutters", navLabel: "Gutters", purpose: "x", sections: ["hero", "services"] }, { min: 275, target: 500, max: 745 });
    expect(rules.join(" ")).toContain("takeaways");
    expect(rules.join(" ")).not.toContain('"honest": true');
  });
});
