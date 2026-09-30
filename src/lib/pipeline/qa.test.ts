import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { countWords, readingGrade, runQaGate } from "./qa";
import { BusinessFacts, Section, SitePage } from "@/lib/schemas/site";

const facts: BusinessFacts = BusinessFacts.parse({
  tenantId: "00000000-0000-0000-0000-000000000001",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  street: "19340 Mack Ave",
  serviceArea: ["Grosse Pointe", "St. Clair Shores"],
  services: [{ name: "Roof replacement" }],
  yearFounded: 1998,
  // The meta description and the claim say "family run" (KK7-H: a family claim
  // needs the owner's statement in description or differentiators).
  description: "Family run roofing company.",
});

function page(over: Partial<Section>): SitePage {
  return SitePage.parse({
    path: "/",
    title: "Vandenberg Roofing",
    metaDescription:
      "Roof replacement and repair in Grosse Pointe and St. Clair Shores, family run since 1998.",
    sections: [
      {
        kind: "hero",
        heading: "Roofing in Grosse Pointe",
        body: "We replace and repair roofs. Call (313) 884-0142.",
        claims: [],
        ...over,
      },
    ],
  });
}

describe("QA gate", () => {
  it("passes clean copy whose claims trace to confirmed facts", () => {
    const report = runQaGate(
      [page({ claims: [{ text: "Family run since 1998", sourceField: "yearFounded" }] })],
      facts,
    );
    expect(report.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("blocks a claim citing a field that is empty in the confirmed record", () => {
    const report = runQaGate(
      [page({ claims: [{ text: "Award winning crew", sourceField: "differentiators" }] })],
      facts,
    );
    expect(report.passed).toBe(false);
    const rules = report.findings.map((f) => f.rule);
    expect(rules).toContain("INV-9 unsourced-claim");
    // The same words are an award claim too (KK7-H), with no award on record.
    expect(report.findings.some((f) => f.rule === "INV-9 unsupported-offer" && f.detail.includes("(award)"))).toBe(true);
  });

  it("blocks a trust signal citing a field that does not exist", () => {
    const report = runQaGate(
      [page({ signals: [{ value: "2,400", label: "roofs", sourceField: "jobsCompleted" }] })],
      facts,
    );
    expect(report.passed).toBe(false);
  });

  it("blocks em dashes", () => {
    const report = runQaGate([page({ body: "We show up on time \u2014 every time." })], facts);
    expect(report.findings.some((f) => f.rule === "style em-dash")).toBe(true);
  });

  it("blocks AI tells", () => {
    const report = runQaGate([page({ body: "In today's fast-paced world, roofing matters." })], facts);
    expect(report.findings.some((f) => f.rule === "style ai-tell")).toBe(true);
  });

  it("blocks banned superlatives that every competitor also uses", () => {
    const report = runQaGate([page({ body: "Quality workmanship and competitive pricing." })], facts);
    expect(report.passed).toBe(false);
    expect(report.findings.filter((f) => f.rule === "copy banned-phrase")).toHaveLength(2);
  });

  it("blocks a monthly payment figure with no Regulation Z terms", () => {
    const report = runQaGate([page({ body: "New roofs from $189/mo." })], facts);
    expect(report.findings.some((f) => f.rule === "INV-13 reg-z-triggering-term")).toBe(true);
  });

  it("blocks placeholder text", () => {
    const report = runQaGate([page({ body: "[INSERT TAGLINE HERE]" })], facts);
    expect(report.passed).toBe(false);
  });

  it("blocks a phone number that does not match the confirmed record", () => {
    const report = runQaGate([page({ body: "Call us at (313) 555-0000 today." })], facts);
    expect(report.findings.some((f) => f.rule === "contact-mismatch")).toBe(true);
  });
});

/**
 * KK13-H6S, ruling 2026-09-30 (sprint kk13): the offer scan reads a trust
 * signal as one statement, value then label, the way a reader sees it. Run
 * 2026-09-30 on the real clock; every record here has no yearFounded (N1).
 */
describe("QA gate reads a trust signal as one statement (KK13-H6S)", () => {
  const fixtureFacts = (slug: string): BusinessFacts => {
    const raw = JSON.parse(readFileSync(join(__dirname, "__fixtures__", slug, "facts.json"), "utf8")) as Record<string, unknown>;
    delete raw.yearFounded;
    return BusinessFacts.parse(raw);
  };
  const base = BusinessFacts.parse({
    tenantId: "00000000-0000-0000-0000-000000000002",
    legalName: "Acme Roofing LLC",
    displayName: "Acme Roofing",
  });
  const withSignal = (value: string, label: string): SitePage[] => [
    SitePage.parse({
      path: "/",
      title: "Acme Roofing",
      metaDescription: "Roof repair and replacement for homes on the east side of the city.",
      sections: [{ kind: "hero", heading: "Roof repair", body: "We fix roofs.", claims: [], signals: [{ value, label, sourceField: "warranty" }] }],
    }),
  ];
  const tenureHits = (pages: SitePage[], f: BusinessFacts) =>
    runQaGate(pages, f).findings.filter((x) => x.rule === "INV-9 unsupported-offer" && x.detail.includes("(tenure)"));
  const offerHits = (pages: SitePage[], f: BusinessFacts) =>
    runQaGate(pages, f).findings.filter((x) => x.rule === "INV-9 unsupported-offer");

  it("must block: value 30 years, label in Warren, sourced to warranty", () => {
    expect(tenureHits(withSignal("30 years", "in Warren"), { ...base, warranty: "10 year workmanship warranty" })).toHaveLength(1);
    // Read apart, "30 years" alone is held to the warranty's own 30; read as one line it is "30 years in Warren".
    expect(tenureHits(withSignal("30 years", "in Warren"), { ...base, warranty: "30-year workmanship warranty" })).toHaveLength(1);
  });

  it("must pass: the three sample warranty signals against their own warranty", () => {
    expect(offerHits(withSignal("10 years", "workmanship warranty"), fixtureFacts("vandenberg-roofing"))).toEqual([]);
    expect(offerHits(withSignal("2 years", "on labor for every job"), fixtureFacts("varrowmere-electric"))).toEqual([]);
    expect(offerHits(withSignal("1 year", "on parts and labor"), fixtureFacts("wendlecote-plumbing"))).toEqual([]);
  });
});

/**
 * KK15-P3, ruling 2026-09-30 (sprint kk15): a star rating, a review score or a
 * count of reviews never appears in copy the model writes. It renders only
 * from the ProofFeed. Run 2026-09-30 on the real clock (N1).
 */
describe("QA gate refuses a rating in written copy (KK15-P3)", () => {
  const record = BusinessFacts.parse({
    tenantId: "00000000-0000-0000-0000-000000000003",
    legalName: "Acme Roofing LLC",
    displayName: "Acme Roofing",
    warranty: "10 year workmanship warranty",
  });
  const meta = "Roof repair and replacement for homes on the east side of the city.";
  const pageWith = (over: Partial<Section>, top: { title?: string; metaDescription?: string } = {}): SitePage[] => [
    SitePage.parse({
      path: "/",
      title: top.title ?? "Acme Roofing",
      metaDescription: top.metaDescription ?? meta,
      sections: [{ kind: "hero", heading: "Roof repair", body: "We fix roofs.", claims: [], ...over }],
    }),
  ];
  const ratingHits = (pages: SitePage[]) => runQaGate(pages, record).findings.filter((f) => f.rule === "INV-9 rating-in-copy");

  it("must block: a rating anywhere a reader sees it", () => {
    const bodies = [
      "Rated 5 stars on Google.",
      "5-star rated on Google.",
      "Rated 4.9 by our customers.",
      "A five-star roofer in Warren.",
      "4.9 out of 5 from 212 homeowners.",
      "4.8/5 on Angi.",
      "A 4.9 average across every platform.",
      "Over 200 five-star reviews.",
      "Hundreds of positive reviews.",
      "\u2605\u2605\u2605\u2605\u2605 from Warren homeowners.",
    ];
    for (const body of bodies) expect({ body, n: ratingHits(pageWith({ body })).length }).toEqual({ body, n: 1 });
    expect(ratingHits(pageWith({ heading: "Rated 4.9 stars" }))).toHaveLength(1);
    expect(ratingHits(pageWith({}, { title: "Acme Roofing, 5-star roofer" }))).toHaveLength(1);
    expect(ratingHits(pageWith({}, { metaDescription: `${meta} Rated 4.9 on Google.` }))).toHaveLength(1);
    expect(ratingHits(pageWith({ signals: [{ value: "4.9", label: "stars on Google", sourceField: "warranty" }] }))).toHaveLength(1);
    expect(ratingHits(pageWith({ items: [{ title: "Rated 5 stars", text: "On Google.", honest: true }] }))).toHaveLength(1);
  });

  it("must pass: ratings of things, counts of other things, and review words with no score", () => {
    for (const body of [
      "Shingles rated for 130 mph winds.",
      "Rated for 50 years.",
      "Open 24/7.",
      "Three steps, five days.",
      "Read our reviews.",
      "Leave us a review on Google.",
      "A Class 4 impact rated shingle.",
      "Rated 2 hours for fire.",
    ]) {
      expect({ body, n: ratingHits(pageWith({ body })).length }).toEqual({ body, n: 0 });
    }
  });
});

describe("readability", () => {
  it("scores plain copy at a low grade and dense copy at a high one", () => {
    const plain = "We fix roofs. We work in Grosse Pointe. Call us and we come look at it.";
    const dense =
      "Our organization facilitates comprehensive residential roofing remediation solutions, " +
      "leveraging multifaceted diagnostic methodologies to optimize structural longevity outcomes.";
    expect(readingGrade(plain)).toBeLessThan(5);
    expect(readingGrade(dense)).toBeGreaterThan(12);
  });

  it("counts words", () => {
    expect(countWords("We fix roofs in Grosse Pointe.")).toBe(6);
  });
});
