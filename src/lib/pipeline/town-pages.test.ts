import { describe, expect, it, beforeEach } from "vitest";
import { BusinessFacts, type TownEvidence } from "@/lib/schemas/site";
import { cityPageGateFailures, pageCapViolations } from "@/lib/seo";
import { usableTownEvidence } from "@/lib/seo/town-evidence";
import { forModel } from "@/lib/schemas/site";
import { useFixtureModels, ownerSuppliedProof, vandenbergFacts } from "@/app/_lib/publish/testing";
import { townEntry } from "./town-pages.fixture";
import { composeTownPages } from "./town-pages";
import { generateSite } from "./run";

/**
 * Issue #487: town pages are built from the owner's per-town evidence and
 * from nothing else. INV-15: the city page gate is fed, never loosened.
 */

const withEvidence = (...entries: TownEvidence[]): BusinessFacts => BusinessFacts.parse({ ...vandenbergFacts(), townEvidence: entries });

describe("composing town pages", () => {
  const facts = withEvidence(townEntry("Harper Woods"), townEntry("Grosse Pointe"));

  it("builds one page per town with evidence, in the owner's service area order", () => {
    const out = composeTownPages(facts, "growth", "trades_replacement");
    expect(out.leftOut).toEqual([]);
    expect(out.pages.map((p) => p.path)).toEqual(["/areas/grosse-pointe", "/areas/harper-woods"]);
    expect(cityPageGateFailures(out.pages, facts)).toEqual([]);
  });

  it("stops at the tier's town cap, counted down the service area", () => {
    // Harper Woods is fourth in the service area: past Foundation's three.
    expect(composeTownPages(facts, "foundation", "trades_replacement").pages.map((p) => p.path)).toEqual(["/areas/grosse-pointe"]);
    expect(composeTownPages(facts, undefined, "trades_replacement").pages).toHaveLength(1);
  });

  it("builds nothing for a town outside the service area, or with no entry", () => {
    expect(composeTownPages(withEvidence(townEntry("Detroit")), "command", "trades_replacement").pages).toEqual([]);
    expect(composeTownPages(vandenbergFacts(), "command", "trades_replacement").pages).toEqual([]);
  });

  it("is still blocked by the gate without the evidence on record, or without it on the page", () => {
    const [page] = composeTownPages(facts, "growth", "trades_replacement").pages;
    // Same page, no record behind it.
    expect(cityPageGateFailures([page!], vandenbergFacts())[0]?.missing).toHaveLength(3);
    // Record behind it, but the page carries none of it: a template with a town name.
    const template = { ...page!, sections: page!.sections.filter((s) => s.kind === "hero") };
    expect(cityPageGateFailures([template], facts)[0]?.missing).toHaveLength(3);
    // The evidence does not carry to another address for the same town.
    expect(cityPageGateFailures([{ ...page!, path: "/grosse-pointe" }], facts)[0]?.missing).toHaveLength(3);
  });

  it("refuses thin entries and one town's words copied onto another", () => {
    const thin = withEvidence(townEntry("Grosse Pointe", { job: "Fixed a roof." }));
    expect(usableTownEvidence(thin, "Grosse Pointe")).toBeNull();
    expect(composeTownPages(thin, "growth", "trades_replacement").leftOut).toHaveLength(1);
    const copied = townEntry("Grosse Pointe");
    const swapped = withEvidence(copied, { ...townEntry("Harper Woods"), job: copied.job.replace("Grosse Pointe", "Harper Woods") });
    expect(composeTownPages(swapped, "growth", "trades_replacement").pages).toEqual([]);
  });

  it("leaves out only the town whose words the copy gate refuses", () => {
    const bad = withEvidence(townEntry("Grosse Pointe"), townEntry("Harper Woods", { job: "We finished 900 roofs on these Harper Woods streets and every single one was free of charge." }));
    const out = composeTownPages(bad, "growth", "trades_replacement");
    expect(out.pages.map((p) => p.path)).toEqual(["/areas/grosse-pointe"]);
    expect(out.leftOut.map((t) => t.town)).toEqual(["Harper Woods"]);
  });

  it("never shows the model the evidence", () => {
    expect(forModel(facts)).not.toHaveProperty("townEvidence");
  });
});

describe("a Growth build with town evidence", () => {
  beforeEach(() => useFixtureModels());

  it("passes the QA gate with the town page in the site, and no cap violation", async () => {
    const facts = withEvidence(townEntry("Harper Woods"));
    const result = await generateSite(facts, { proof: ownerSuppliedProof(), surface: "publish", tier: "growth" });
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result.pages.map((p) => p.path)).toContain("/areas/harper-woods");
    expect(result.plan.pages.map((p) => p.path)).toContain("/areas/harper-woods");
    expect(pageCapViolations(result.pages, facts, "growth")).toEqual([]);
  });

  it("adds no town page when there is no evidence", async () => {
    const result = await generateSite(vandenbergFacts(), { proof: ownerSuppliedProof(), tier: "growth" });
    expect(result.pages).toHaveLength(6);
  });
});
