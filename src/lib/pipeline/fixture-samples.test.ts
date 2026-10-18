import { beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BusinessFacts, type SitePage } from "@/lib/schemas/site";
import { SampleRecordRefusal, sampleFactViolations } from "@/lib/schemas/sample";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import type { ModelProvider } from "@/lib/providers/types";
import { renderSite } from "@/lib/render/html";
import { THEME_IDS } from "@/lib/design/themes";
import { PACKS } from "@/lib/industry/packs";
import { generateSite, type GenerationResult } from "./run";
import { runQaGate } from "./qa";
import { gateRenderedSite } from "./qa-rendered";
import {
  SAMPLE_FIXTURES,
  SAMPLE_FIXTURE_ROOT,
  TEST_SAMPLE_FIXTURES,
  gateSample,
  isSampleSlug,
  isServedSampleSlug,
  loadSampleFixture,
  servedSampleFactProblems,
} from "./fixture-samples";

/**
 * The public sample gallery's fixtures. docs/03 INV-10, ruling 2026-09-29
 * (sprint kk). SG9 asks for three things of the fixtures: a scan that fails on
 * a non-fictional phone, email or licence or any certification; an SG2 record
 * for every sample; and (with SG8) each sample passing the QA gate against its
 * own facts. This adds the rendered gate in every theme, the refusals SG1 puts
 * on the pipeline, and the rule that the gallery list and the flag agree.
 */

function useProvider(models: ModelProvider) {
  setProviders({
    models,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

/** A provider that fails the test if the pipeline spends a call. */
const noCalls: ModelProvider = {
  async structured() {
    throw new Error("A model call was made for a run that must refuse before PLAN.");
  },
};

const blockers = <F extends { severity: string }>(findings: F[]): F[] => findings.filter((f) => f.severity === "blocker");

/** Every fixture that carries the flag: the three served samples and the six kept as test fixtures. */
const EVERY_SAMPLE = [...SAMPLE_FIXTURES, ...TEST_SAMPLE_FIXTURES];
const served = (slug: string) => SAMPLE_FIXTURES.some((s) => s.slug === slug);

describe("the sample list and the SG1 flag agree", () => {
  it("serves exactly the three demo samples of issue #43, as Brendan approved", () => {
    expect(SAMPLE_FIXTURES.map((s) => s.slug)).toEqual(["tessaloma-plumbing", "cobbanridge-roofing", "halvernook-heating-cooling"]);
    expect(SAMPLE_FIXTURES.map((s) => s.trade)).toEqual(["plumbing", "roofing", "heating and cooling"]);
  });

  it("keeps the six earlier samples as test fixtures only, never in the served list", () => {
    expect(TEST_SAMPLE_FIXTURES).toHaveLength(6);
    for (const t of TEST_SAMPLE_FIXTURES) {
      expect(isSampleSlug(t.slug), t.slug).toBe(true);
      expect(isServedSampleSlug(t.slug), t.slug).toBe(false);
      expect(SAMPLE_FIXTURES.some((s) => (s.slug as string) === t.slug), t.slug).toBe(false);
    }
  });

  it("flags every listed sample, and lists every flagged fixture", () => {
    const flagged = readdirSync(SAMPLE_FIXTURE_ROOT)
      .filter((d) => existsSync(join(SAMPLE_FIXTURE_ROOT, d, "facts.json")))
      .filter((d) => (JSON.parse(readFileSync(join(SAMPLE_FIXTURE_ROOT, d, "facts.json"), "utf8")) as { sample?: unknown }).sample === true)
      .sort();
    expect(flagged).toEqual(EVERY_SAMPLE.map((s) => s.slug).sort());
  });

  it("never lists the private roofing fixture, which fails SG2", () => {
    expect(EVERY_SAMPLE.map((s) => s.slug)).not.toContain("vandenberg-roofing");
  });

  it("serves the two trade packs, with no medical or dental sample", () => {
    const packs = SAMPLE_FIXTURES.map((s) => loadSampleFixture(s.slug).plan.pack);
    expect(packs).toEqual(["trades_emergency", "trades_replacement", "trades_emergency"]);
  });

  it("serves samples in real states, with the made-up town as the only place named", () => {
    const regions = SAMPLE_FIXTURES.map((s) => loadSampleFixture(s.slug).facts.region);
    expect(regions).toEqual(["AZ", "GA", "VT"]);
    for (const { slug } of SAMPLE_FIXTURES) {
      const f = loadSampleFixture(slug).facts;
      expect(f.serviceArea, slug).toEqual([f.city]);
      expect(f.postalCode, slug).toBeUndefined();
      expect(f.street, slug).toBeUndefined();
      expect(f.licenses, slug).toEqual([]);
      expect(f.people, slug).toEqual([]);
      expect(f.certifications, slug).toEqual([]);
      expect(f.brands, slug).toEqual([]);
      expect(f.insuranceAccepted, slug).toEqual([]);
    }
  });

  it("uses a different phone line for every sample", () => {
    const phones = EVERY_SAMPLE.map((s) => loadSampleFixture(s.slug).facts.phone);
    expect(new Set(phones).size).toBe(phones.length);
  });
});

describe("issue #43: a served sample states no tenure and no job count", () => {
  it.each(SAMPLE_FIXTURES.map((s) => [s.slug] as const))("%s carries neither", (slug) => {
    const facts = loadSampleFixture(slug).facts;
    expect(servedSampleFactProblems(facts)).toEqual([]);
    expect(facts.yearFounded).toBeUndefined();
    expect(facts.jobsCompleted).toBeUndefined();
  });

  it("the check fails a sample with a founding year or a job count", () => {
    const facts = loadSampleFixture(SAMPLE_FIXTURES[0].slug).facts;
    expect(servedSampleFactProblems({ ...facts, yearFounded: 2014 })).toEqual([expect.stringMatching(/^yearFounded/)]);
    expect(servedSampleFactProblems({ ...facts, jobsCompleted: 3106 })).toEqual([expect.stringMatching(/^jobsCompleted/)]);
    // The six test fixtures carry both, which is why they are no longer served.
    expect(servedSampleFactProblems(loadSampleFixture("wendlecote-plumbing").facts)).toHaveLength(2);
  });
});

describe.each(EVERY_SAMPLE.map((s) => [s.slug] as const))("sample %s", (slug) => {
  const dir = join(SAMPLE_FIXTURE_ROOT, slug);
  let result: GenerationResult;

  beforeAll(async () => {
    useProvider(fakeModelProvider(dir));
    const sample = loadSampleFixture(slug);
    result = await generateSite(sample.facts, { ...(sample.proof ? { proof: sample.proof } : {}), surface: "preview" });
  });

  it("SG9 scan: SG3 values are fictional by construction", () => {
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    expect(sampleFactViolations(facts)).toEqual([]);
    expect(facts.phone).toMatch(/^\([2-9]\d\d\) 555-01\d\d$/);
    expect(facts.email ?? "a@example.com").toMatch(/@(example\.(com|net|org)|[a-z0-9-]+\.example)$/);
    for (const l of facts.licenses) if (l.number) expect(l.number).toMatch(/^SAMPLE-\d+$/);
    expect(facts.certifications).toEqual([]);
  });

  it("SG9: carries its SG2 name check, dated, with the queries and the result", () => {
    const readme = join(dir, "README.md");
    expect(existsSync(readme)).toBe(true);
    const text = readFileSync(readme, "utf8");
    const facts = loadSampleFixture(slug).facts;
    expect(text).toContain("SG2");
    expect(text).toContain(facts.displayName);
    expect(text).toMatch(/2026-\d\d-\d\d/);
    expect(text).toMatch(/business entity search/i);
    expect(text).toMatch(/web search/i);
    expect(text).toMatch(/^Result: /m);
    if (served(slug)) {
      // Issue #43: SG2 adapted to the sample's own state. What this session
      // could not run is marked as owed, never written as a result.
      const registers: Record<string, RegExp[]> = {
        AZ: [/Arizona Corporation Commission/, /Registrar of Contractors/],
        GA: [/Georgia Secretary of State/, /Georgia roofing licence lookup/],
        VT: [/Vermont Secretary of State/, /Office of Professional Regulation/],
      };
      for (const r of registers[facts.region ?? ""] ?? [/no register list for this state/]) expect(text).toMatch(r);
      expect(text).toMatch(/USGS GNIS/);
      expect(text).toMatch(/exact phrase: Done 2026-10-17/);
      expect(text).toMatch(/To run before the flag flips/);
      expect(text).toMatch(/^Result: not cleared yet\./m);
    } else {
      expect(text).toMatch(/LARA licensee search/i);
    }
    // SG3, the street: removed from every sample rather than checked against
    // city records (queen, sprint kk; docs/03 INV-10 G2's alternative).
    expect(facts.street).toBeUndefined();
    expect(text).toMatch(/^## SG3 street check\n\nStreet: none\./m);
  });

  it("was recorded through the handoff channel, not written by hand into the fixture", () => {
    const record = JSON.parse(readFileSync(join(dir, "handoff.json"), "utf8")) as { channel: string; qaPassed: boolean; costUsd: number };
    expect(record.channel).toBe("handoff");
    expect(record.qaPassed).toBe(true);
    expect(record.costUsd).toBe(0);
  });

  it("SG7: carries no review, rating or count", () => {
    const proof = loadSampleFixture(slug).proof;
    if (proof) {
      expect(proof.reviews).toEqual([]);
      expect(proof.averageRating).toBeUndefined();
      expect(proof.reviewCount).toBeUndefined();
    }
  });

  it("SG8: passes the QA gate against its own facts, with no blocker and no warning but the state licence reminder", () => {
    expect(blockers(result.qa.findings)).toEqual([]);
    // The one warning a sample may carry is the gate's own INV-11 reminder in a
    // state with no rule for a pack some state has one for (the GA roofer). It
    // is the warning a real roofer there gets, so it is not suppressed (kk3).
    const reminder = (f: { rule: string; severity: string }) => f.rule === "INV-11 state-license-display" && f.severity === "warning";
    expect(result.qa.findings.filter((f) => !reminder(f))).toEqual([]);
    expect(result.qa.findings.some(reminder)).toBe(slug === "cobbanridge-roofing");
    expect(result.qa.passed).toBe(true);
  });

  it("the replay equals the recording, and gateSample agrees with the run", () => {
    const sample = loadSampleFixture(slug);
    expect(result.pages).toEqual(sample.pages);
    expect(result.plan).toEqual(sample.plan);
    expect(gateSample(sample).passed).toBe(true);
  });

  it("fills every section its pack requires and stays inside the pack's budget and grade", () => {
    const pack = PACKS[result.plan.pack];
    const home = result.pages.find((p) => p.path === "/")!;
    const kinds = new Set(home.sections.map((s) => s.kind));
    for (const required of pack.required) expect(kinds.has(required)).toBe(true);
    expect(result.qa.metrics.words).toBeGreaterThanOrEqual(pack.words.min);
    expect(result.qa.metrics.words).toBeLessThanOrEqual(pack.words.max);
    expect(result.qa.metrics.readingGrade).toBeLessThanOrEqual(pack.readingGrade);
  });

  it("is not thin: at least four pages, and a dedicated page for at least two services", () => {
    expect(result.pages.length).toBeGreaterThanOrEqual(4);
    const servicePages = result.pages.filter((p) => p.path !== "/" && !/^\/(about|contact)/.test(p.path));
    expect(servicePages.length).toBeGreaterThanOrEqual(2);
  });

  it("no page copy names the product or calls the site a launch or a case study (SG8)", () => {
    const text = JSON.stringify(result.pages).toLowerCase();
    for (const word of ["customerready", "case study", "launched", "built for", "northlight"]) {
      expect(text).not.toContain(word);
    }
  });

  it.each(THEME_IDS.map((t) => [t] as const))("passes the rendered gate in theme %s, with the preview marker on and off", (themeId) => {
    const sample = loadSampleFixture(slug);
    for (const previewBanner of [true, false]) {
      const rendered = result.pages.map((page: SitePage) => ({
        path: page.path,
        html: renderSite({
          facts: sample.facts,
          plan: { ...result.plan, theme: themeId },
          pages: result.pages,
          activePath: page.path,
          siteUrl: `https://preview.invalid`,
          ...(sample.proof ? { proof: sample.proof } : {}),
          previewBanner,
        }),
      }));
      for (const page of rendered) expect(page.html).toContain(`data-theme="${themeId}"`);
      // The record and pack, as run.ts and served-gate.ts pass them.
      expect(blockers(gateRenderedSite(rendered, { siteUrl: "https://preview.invalid", pack: result.plan.pack, facts: sample.facts }))).toEqual([]);
      // SG7 as rendered: no star, no rating, no review body.
      for (const page of rendered) {
        expect(page.html).not.toContain("★");
        expect(page.html).not.toMatch(/class="stars"|out of 5/);
      }
    }
  });
});

describe("SG1 refusals on the pipeline", () => {
  const sample = () => loadSampleFixture(SAMPLE_FIXTURES[0].slug);

  it("generateSite refuses a sample on the publish surface before any model call", async () => {
    useProvider(noCalls);
    const s = sample();
    await expect(generateSite(s.facts, { ...(s.proof ? { proof: s.proof } : {}), surface: "publish" })).rejects.toBeInstanceOf(SampleRecordRefusal);
  });

  it("generateSite refuses owner photos for a sample before any model call", async () => {
    useProvider(noCalls);
    const s = sample();
    await expect(
      generateSite(s.facts, { ...(s.proof ? { proof: s.proof } : {}), ownerPhotos: { mapFor: () => ({}) } }),
    ).rejects.toMatchObject({ name: "SampleRecordRefusal", path: "photo_link" });
  });

  it("the QA gate blocks a sample on the publish surface", () => {
    const s = sample();
    const report = runQaGate(s.pages, s.facts, s.plan.pack, s.proof, "publish");
    expect(blockers(report.findings).map((f) => f.rule)).toContain("SG1 sample-publish");
  });

  it("the QA gate blocks a sample carrying an invented review (SG7)", () => {
    const s = sample();
    const proof = {
      reviews: [{ provenance: "invented_composite" as const, author: "Pat D.", town: "Clawson", rating: 5, body: "Good roof." }],
    };
    const report = runQaGate(s.pages, s.facts, s.plan.pack, proof, "preview");
    expect(blockers(report.findings).map((f) => f.rule)).toContain("SG7 sample-review-content");
  });

  it("the QA gate blocks a sample whose phone rings a real exchange (SG3)", () => {
    const s = sample();
    const report = runQaGate(s.pages, { ...s.facts, phone: "(248) 884-0114" }, s.plan.pack, s.proof, "preview");
    expect(blockers(report.findings).map((f) => f.rule)).toContain("SG3 sample-fictional-values");
  });

  it("the QA gate blocks a sample with a street, in the facts or in the copy (SG3)", () => {
    const s = sample();
    const withStreet = runQaGate(s.pages, { ...s.facts, street: "1180 Harlow Lane" }, s.plan.pack, s.proof, "preview");
    expect(blockers(withStreet.findings).map((f) => f.where)).toContain("business_facts.street");
    const contact = s.pages.find((p) => p.path === "/contact")!;
    const planted = { ...contact, metaDescription: `${contact.metaDescription} 1180 Harlow Lane, ${s.facts.city}.` };
    const inCopy = runQaGate(s.pages.map((p) => (p.path === "/contact" ? planted : p)), s.facts, s.plan.pack, s.proof, "preview");
    expect(blockers(inCopy.findings)).toContainEqual(expect.objectContaining({ rule: "SG3 sample-street", where: "/contact" }));
  });

  it("no check is skipped or relaxed for a sample: the flag only adds SG blockers (docs/03 INV-10, kk3)", () => {
    // Each sample, and the private roofing fixture as a would-be sample with
    // its street and licence line gone (the case the refused licence skip
    // passed), gates the same with the flag as without it, apart from SG rules.
    const nonSg = (fs: Array<{ rule: string; where: string; severity: string }>) =>
      fs.filter((f) => !f.rule.startsWith("SG")).map((f) => `${f.severity} ${f.rule} ${f.where}`).sort();
    const cases = SAMPLE_FIXTURES.map((s) => loadSampleFixture(s.slug));
    const dir = join(SAMPLE_FIXTURE_ROOT, "vandenberg-roofing");
    const { street: _street, ...vb } = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    const vbPages = readdirSync(join(dir, "pages"))
      .filter((n) => n.endsWith(".json") && !n.includes("hallucinated"))
      .map((n) => JSON.parse(readFileSync(join(dir, "pages", n), "utf8")) as SitePage);
    const vbCase = { facts: { ...vb, licenses: [] }, pages: vbPages, plan: { pack: "trades_replacement" as const }, proof: { reviews: [] } };
    let sawBlocker = false;
    for (const c of [...cases, vbCase]) {
      const { sample: _flag, ...real } = c.facts as BusinessFacts;
      const flagged = runQaGate(c.pages, { ...real, sample: true }, c.plan.pack, c.proof, "preview");
      const unflagged = runQaGate(c.pages, real as BusinessFacts, c.plan.pack, c.proof, "preview");
      expect(nonSg(flagged.findings)).toEqual(nonSg(unflagged.findings));
      if (nonSg(flagged.findings).some((f) => f.startsWith("blocker pack missing-required-data business_facts.licenses"))) sawBlocker = true;
    }
    // The would-be roofing sample is blocked for its missing licence line, flag or no flag.
    expect(sawBlocker).toBe(true);
  });

  it("a claim may not cite the sample flag as its source", () => {
    const s = sample();
    const home = s.pages[0]!;
    const planted = {
      ...home,
      sections: [{ ...home.sections[0]!, claims: [{ text: "Made up", sourceField: "sample" }] }, ...home.sections.slice(1)],
    };
    const report = runQaGate([planted, ...s.pages.slice(1)], s.facts, s.plan.pack, s.proof, "preview");
    expect(report.findings.some((f) => f.rule === "INV-9 unsourced-claim" && f.detail.includes("business_facts.sample"))).toBe(true);
  });

  it("a real record is untouched by the sample rules", async () => {
    const dir = join(SAMPLE_FIXTURE_ROOT, "vandenberg-roofing");
    useProvider(fakeModelProvider(dir));
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    const result = await generateSite(facts, { proof: { reviews: [] }, surface: "preview" });
    expect(result.qa.findings.filter((f) => f.rule.startsWith("SG"))).toEqual([]);
  });
});

/**
 * ADR-0026: a sample is gated at the claims contract its copy was written
 * under. Every sample records 1 today, so the gate's output is unchanged; a
 * sample recorded under 2 is gated at 2, and a caller that builds the sample
 * object by hand still gets the fixture's own contract.
 */
describe("gateSample gates at the fixture's claims contract (ADR-0026)", () => {
  it("loads each test sample's recorded contract, 1, and gates exactly as runQaGate at 1", () => {
    for (const { slug } of TEST_SAMPLE_FIXTURES) {
      const sample = loadSampleFixture(slug);
      expect({ slug, contract: sample.claimsContract }).toEqual({ slug, contract: 1 });
      const report = gateSample(sample);
      expect(report.passed).toBe(true);
      expect(report.findings).toEqual(runQaGate(sample.pages, sample.facts, sample.plan.pack, sample.proof, "preview").findings);
    }
  });

  it("loads each served sample's recorded contract, 2 (handoff recordings since ADR-0026), and gates at 2", () => {
    for (const { slug } of SAMPLE_FIXTURES) {
      const sample = loadSampleFixture(slug);
      expect({ slug, contract: sample.claimsContract }).toEqual({ slug, contract: 2 });
      const report = gateSample(sample);
      expect(report.passed).toBe(true);
      expect(report.findings).toEqual(runQaGate(sample.pages, sample.facts, sample.plan.pack, sample.proof, "preview", undefined, 2).findings);
    }
  });

  it("a sample recorded under contract 2 is gated at 2", () => {
    const root = mkdtempSync(join(tmpdir(), "sample-contract-"));
    try {
      const slug = "wendlecote-plumbing";
      cpSync(join(SAMPLE_FIXTURE_ROOT, slug), join(root, slug), { recursive: true });
      const handoff = join(root, slug, "handoff.json");
      writeFileSync(handoff, JSON.stringify({ ...JSON.parse(readFileSync(handoff, "utf8")), claimsContract: 2 }));
      const sample = loadSampleFixture(slug, root);
      expect(sample.claimsContract).toBe(2);
      // Wendlecote's copy states its founding year, which contract 2 bars.
      const two = gateSample(sample);
      expect(two.passed).toBe(false);
      expect(two.findings.some((f) => f.rule.startsWith("ADR-0026") || f.rule.startsWith("INV-9"))).toBe(true);
      expect(gateSample({ ...sample, claimsContract: 1 }).passed).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a sample object built without a contract is gated at its fixture's own", () => {
    const { claimsContract: _recorded, ...bare } = loadSampleFixture("wendlecote-plumbing");
    expect(gateSample(bare).passed).toBe(true);
    expect(gateSample({ ...bare, claimsContract: 2 }).passed).toBe(false);
  });
});
