import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, Section, SitePage } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { copyStrings } from "./qa";
import { fixSectionCopy, sentencesOf } from "./copy-walk";
import { dropRepaymentPeriods } from "./repayment-period";
import { dropUnsupportedFacts } from "./unsupported-facts";
import { blockedSentences } from "./blocked-sentences";

/**
 * #520 third run (2026-12-09, row 8653ca23, $0.2968): the gate discarded the
 * build for two things, replayed here with the fake model, no paid call.
 * 1. "APR, up to 84 months" in the financing section of / and
 *    /roof-replacement. #531 cut it from the body, but the gate reads every
 *    copy string on a section (claims included), and the blocked-sentence
 *    capture read sectionText, so it saved nothing.
 * 2. /siding FAQ: "Sam Brennan has been in the trade for 28 years and holds
 *    Michigan Residential Builder license SAMPLE-0000.", with no yearFounded
 *    and no such licence number on record.
 */
const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const RUN3_CLAIM = "9.99% APR, up to 84 months, no money down.";
const RUN3_TENURE = "Sam Brennan has been in the trade for 28 years and holds Michigan Residential Builder license SAMPLE-0000.";

type RawSection = { kind: string; claims?: { text: string; sourceField: string }[]; items: { title: string; text?: string; honest?: boolean }[] };
type RawPage = { sections: RawSection[] };

function fixtureWith(edits: Record<string, (page: RawPage) => void>): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-520-run3-"));
  cpSync(ROOFING, dir, { recursive: true });
  for (const [file, edit] of Object.entries(edits)) {
    const path = join(dir, "pages", file);
    const page = JSON.parse(readFileSync(path, "utf8")) as RawPage;
    edit(page);
    writeFileSync(path, JSON.stringify(page));
  }
  return dir;
}
const kind = (page: RawPage, k: string) => page.sections.find((s) => s.kind === k)!;
const financingClaim = (page: RawPage) => {
  const at = page.sections.findIndex((s) => s.kind === "financing");
  const claims = [{ text: RUN3_CLAIM, sourceField: "financing" }];
  // Run 3's plan put a financing section on /roof-replacement; the fixture page has none, so one is added there.
  if (at >= 0) page.sections[at]!.claims = claims;
  else page.sections.splice(page.sections.length - 1, 0, { kind: "financing", heading: "Paying for a new roof", body: "Third party financing, 9.99% APR, no money down.", claims, items: [] } as RawSection);
};
const tenureFaq = (text: string) => (page: RawPage) => {
  kind(page, "faq").items.push({ title: "Who does the work?", text, honest: false });
};

function configure(dir: string) {
  setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}
const record = (over: Record<string, unknown> = {}) => BusinessFacts.parse({ ...(loadFixture(ROOFING, "facts.json") as object), ...over });
const noYear = () => {
  const r = { ...(loadFixture(ROOFING, "facts.json") as Record<string, unknown>) };
  delete r.yearFounded;
  return BusinessFacts.parse(r);
};
const without = (...keys: string[]) => {
  const r = { ...(loadFixture(ROOFING, "facts.json") as Record<string, unknown>) };
  for (const k of keys) delete r[k];
  return BusinessFacts.parse(r);
};
const build = (facts: BusinessFacts) => generateSite(facts, { proof: loadFixtureProof(ROOFING), surface: "preview" });
const blockers = (r: { qa: { findings: { severity: string; rule: string; where: string }[] } }) => r.qa.findings.filter((f) => f.severity === "blocker");

describe("#520 run 3, failure 1: the period comes off every field the gate reads", () => {
  it("a financing claim stating the period on / and /roof-replacement no longer blocks", async () => {
    configure(fixtureWith({ "home.json": financingClaim, "roof-replacement.json": financingClaim }));
    const result = await build(record());
    expect(blockers(result)).toEqual([]);
    expect(JSON.stringify(result.pages)).not.toContain("84 months");
    for (const path of ["/", "/roof-replacement"]) {
      const fin = result.pages.find((p) => p.path === path)!.sections.find((s) => s.kind === "financing")!;
      expect(fin.claims.map((c) => c.text)).toContain("9.99% APR, no money down.");
    }
    expect(result.qa.findings.filter((f) => f.rule === "financing period-dropped").length).toBeGreaterThanOrEqual(2);
  });

  it("a claim that only states the period comes off whole", () => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the period drop.", sections: [{ kind: "financing", heading: "H", claims: [{ text: "Up to 84 months.", sourceField: "financing" }, { text: "No money down.", sourceField: "financing" }] }] });
    const out = dropRepaymentPeriods([page], record());
    expect(out.pages[0]!.sections[0]!.claims.map((c) => c.text)).toEqual(["No money down."]);
  });

  it("blocked sentences are read from the gate's strings, claims included", () => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the period drop.", sections: [{ kind: "financing", heading: "H", body: "9.99% APR, no money down.", claims: [{ text: RUN3_CLAIM, sourceField: "financing" }] }] });
    const out = blockedSentences([page], [{ rule: "INV-9 unsupported-offer", where: "/ section[0] (financing)", detail: 'States "APR, up to 84 months" (financing_terms) with no fact behind it.', severity: "blocker" }]);
    expect(out[0]!.sentences).toEqual([RUN3_CLAIM]);
  });

  it("blocked sentences cover the title and meta description findings", () => {
    const page = SitePage.parse({ path: "/x", title: "Roofing for 28 years", metaDescription: "A plain local page used in this test of the blocked sentence capture.", sections: [{ kind: "hero", heading: "H" }] });
    const out = blockedSentences([page], [{ rule: "INV-9 unsupported-offer", where: "/x title", detail: 'States "28 years" (tenure) with no fact behind it.', severity: "blocker" }]);
    expect(out[0]!.sentences).toEqual(["Roofing for 28 years"]);
  });
});

describe("#520 run 3, failure 2: no years or licence the record does not hold", () => {
  it("the /siding FAQ answer from run 3 comes off and the build passes", async () => {
    configure(fixtureWith({ "gutters-and-siding.json": tenureFaq(RUN3_TENURE) }));
    const result = await build(noYear());
    // The fixture's other pages cite the founding year this record leaves out; only the siding page is under test.
    expect(blockers(result).filter((f) => f.where.startsWith("/gutters-and-siding"))).toEqual([]);
    expect(JSON.stringify(result.pages)).not.toContain("28 years");
    expect(JSON.stringify(result.pages)).not.toContain("SAMPLE-0000");
    expect(result.qa.findings.some((f) => f.rule === "fact sentence-dropped" && f.severity === "warning")).toBe(true);
  });

  it("a longer answer with the run 3 sentence goes whole, never cut down", async () => {
    configure(fixtureWith({ "gutters-and-siding.json": tenureFaq(`The owner is on every job. ${RUN3_TENURE}`) }));
    const result = await build(noYear());
    expect(blockers(result).filter((f) => f.where.startsWith("/gutters-and-siding"))).toEqual([]);
    const faq = result.pages.find((p) => p.path === "/gutters-and-siding")!.sections.find((s) => s.kind === "faq")!;
    expect(faq.items.find((i) => i.title === "Who does the work?")).toBeUndefined();
    expect(faq.items.length).toBeGreaterThan(0);
  });

  // Sentry FAIL on bebab3a, row 1: "Yes." left under "Are you insured?" still claims insurance.
  it("never leaves a bare reply under a question: the insured answer goes whole", () => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [{ kind: "faq", heading: "H", items: [{ title: "Are you insured?", text: "Yes. We are fully insured." }, { title: "Do you do gutters?", text: "Yes, seamless aluminum." }] }] });
    const out = dropUnsupportedFacts([page], without("yearFounded", "insuranceLiability"));
    expect(out.pages[0]!.sections[0]!.items.map((i) => i.title)).toEqual(["Do you do gutters?"]);
    expect(JSON.stringify(out.pages)).not.toContain("insured");
  });

  // Sentry FAIL on bebab3a, row 2: "St." is not a sentence end.
  it("never splits a sentence at St. or an initial", () => {
    expect(sentencesOf("We work in St. Clair Shores. Call J. R. Smith today.")).toEqual(["We work in St. Clair Shores.", "Call J. R. Smith today."]);
    const body = "Most of our jobs are in St. Clair Shores. We have been in the trade for 28 years.";
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [{ kind: "about", heading: "H", body }] });
    expect(dropUnsupportedFacts([page], noYear()).pages[0]!.sections[0]!.body).toBe("Most of our jobs are in St. Clair Shores.");
    const lone = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [{ kind: "about", heading: "H", body: "Since 28 years we have served St. Clair Shores." }] });
    expect(dropUnsupportedFacts([lone], noYear()).pages[0]!.sections[0]!.body).toBe("Since 28 years we have served St. Clair Shores.");
  });

  // Sentry FAIL on f803e43, rows 1 and 2: no bare "Yes." under a question, in any form.
  it.each([
    ["a second FAQ section whose only entry is flagged", { kind: "faq", heading: "Insurance", items: [{ title: "Are you insured?", text: "Yes. We are fully insured." }] }],
    ["a section headed by the question", { kind: "about", heading: "Are you insured?", body: "Yes. We are fully insured." }],
    ["a service item titled with the question", { kind: "services", heading: "H", items: [{ title: "Are you insured?", text: "Yes. We are fully insured." }] }],
    ["a services section headed by the question (Sentry FAIL on ac08eb0)", { kind: "services", heading: "Are you insured?", items: [{ title: "Coverage", text: "Yes. We are fully insured." }] }],
    ["a claim under a question heading", { kind: "about", heading: "Are you insured?", claims: [{ text: "Yes. We are fully insured.", sourceField: "description" }] }],
    ["a body that asks the question itself", { kind: "about", heading: "H", body: "Are you insured? Yes. We are fully insured." }],
  ])("keeps the answer whole for the gate: %s", (_label, section) => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [section] });
    const out = dropUnsupportedFacts([page], without("yearFounded", "insuranceLiability"));
    expect(JSON.stringify(out.pages)).toContain("Yes. We are fully insured.");
    expect(out.dropped).toEqual([]);
  });

  // Sentry FAIL on f803e43, row 3: the period cut works whatever starts the next sentence, as on main.
  it.each(["$0 down on approved credit.", "- no money down.", "no money down."])("still cuts the period before %s", (next) => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the period drop.", sections: [{ kind: "financing", heading: "H", body: `We offer 9.99% APR, up to 84 months. ${next}` }] });
    const body = dropRepaymentPeriods([page], record()).pages[0]!.sections[0]!.body!;
    expect(body).not.toContain("84 months");
    expect(body).toContain(next);
  });

  // Sentry FAIL on bebab3a: a service keeps its real title; only the unsupported description goes.
  it("keeps a service title when its description is only the unsupported sentence", () => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [{ kind: "services", heading: "H", items: [{ title: "Vinyl siding", text: "We have been in the trade for 28 years." }, { title: "Seamless gutters", text: "Cut on site. Licensed by the state for 28 years." }] }] });
    const items = dropUnsupportedFacts([page], noYear()).pages[0]!.sections[0]!.items;
    expect(items.map((i) => i.title)).toEqual(["Vinyl siding", "Seamless gutters"]);
    expect(items[0]!.text).toBeUndefined();
    expect(items[1]!.text).toBe("Cut on site.");
  });

  it("keeps a tenure line and a licence number the record does hold", () => {
    const keep = "Roofing on the east side since 1998. Michigan Residential Builder license 2102214887.";
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [{ kind: "about", heading: "H", body: keep }] });
    const out = dropUnsupportedFacts([page], record());
    expect(out.dropped).toEqual([]);
    expect(out.pages[0]!.sections[0]!.body).toBe(keep);
  });

  it("drops a tenure trust signal and a licence-number claim with nothing on record", () => {
    const page = SitePage.parse({
      path: "/",
      title: "T",
      metaDescription: "A plain local page used in this test of the fact drop here.",
      sections: [{ kind: "trust_bar", heading: "H", signals: [{ value: "28 years", label: "in the trade", sourceField: "description" }, { value: "Same week", label: "estimates", sourceField: "differentiators" }], claims: [{ text: "Licensed since 1998.", sourceField: "licenses" }, { text: "License #9999999 on file.", sourceField: "licenses" }, { text: "Same week estimates.", sourceField: "differentiators" }] }],
    });
    const out = dropUnsupportedFacts([page], noYear());
    expect(out.pages[0]!.sections[0]!.signals.map((s) => s.value)).toEqual(["Same week"]);
    expect(out.pages[0]!.sections[0]!.claims.map((c) => c.text)).toEqual(["Same week estimates."]);
  });

  it("never empties a field: a lone unsupported answer stays for the gate when it is the only item", () => {
    const page = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the fact drop here.", sections: [{ kind: "faq", heading: "H", items: [{ title: "Who?", text: RUN3_TENURE }] }] });
    const out = dropUnsupportedFacts([page], noYear());
    expect(out.pages[0]!.sections[0]!.items[0]!.text).toBe(RUN3_TENURE);
  });
});

describe("the fixes and the gate read the same fields", () => {
  it("fixSectionCopy is shown every string copyStrings returns, on a section with every field filled", () => {
    const section = Section.parse({
      kind: "about",
      takeaways: ["takeaway one."],
      eyebrow: "eyebrow",
      heading: "heading",
      body: "body one. body two.",
      claims: [{ text: "claim text.", sourceField: "description" }],
      items: [{ title: "item title", text: "item text.", meta: "item meta" }],
      bullets: ["bullet."],
      prices: [{ label: "price label", low: 1, high: 2, unit: "unit", includes: "includes." }],
      gallery: [{ caption: "caption.", town: "town", date: "date" }],
      people: [{ name: "name", role: "role", credential: "credential", bio: "bio." }],
      signals: [{ value: "value", label: "label", sourceField: "description" }],
      priceDrivers: ["driver."],
      actions: [{ label: "action", href: "/x", kind: "anchor" }],
    });
    const seen = new Set<string>();
    fixSectionCopy(section, (t) => {
      seen.add(t);
      return undefined;
    });
    const read = copyStrings(section).flatMap(sentencesOf);
    expect(read.filter((s) => !seen.has(s))).toEqual([]);
    expect(read).toContain("claim text.");
  });
});
