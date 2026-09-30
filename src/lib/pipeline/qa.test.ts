import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLAIM_NUMBERS_ON_BY_DEFAULT, countWords, readingGrade, runQaGate } from "./qa";
import { SAMPLE_FIXTURES, loadSampleFixture } from "./fixture-samples";
import { BusinessFacts, Section, SitePage, SitePlan, type ProofFeed } from "@/lib/schemas/site";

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

/**
 * KK16-P3b and KK15-P1 at the gate, ruling 2026-09-30 (sprint kk16). Run
 * 2026-09-30 on the real clock (N1).
 */
describe("QA gate, kk16: review scores and claim numbers", () => {
  const record = BusinessFacts.parse({
    tenantId: "00000000-0000-0000-0000-000000000004",
    legalName: "Acme Roofing LLC",
    displayName: "Acme Roofing",
    warranty: "10 year workmanship warranty",
  });
  const meta = "Roof repair and replacement for homes on the east side of the city.";
  const pageWith = (over: Partial<Section>): SitePage[] => [
    SitePage.parse({
      path: "/",
      title: "Acme Roofing",
      metaDescription: meta,
      sections: [{ kind: "hero", heading: "Roof repair", body: "We fix roofs.", claims: [], ...over }],
    }),
  ];
  const hits = (pages: SitePage[], rule: string, f: BusinessFacts = record, support?: ReadonlySet<string>) =>
    runQaGate(pages, f, undefined, undefined, "preview", { support }).findings.filter((x) => x.rule === rule);

  it("KK16-P3b must block: a score beside a rating word or a platform, and the score forms", () => {
    for (const body of [
      "4.9 on Google.",
      "A 4.9 Google rating.",
      "Google rating: 4.9.",
      "Our Google score is 4.9.",
      "Customers rate us 4.9.",
      "Homeowners give us 4.9.",
      "A 4.9-rated roofer.",
      "Perfect 5.0 on Google.",
      "Top-rated with a 4.9.",
      "Five out of five from Warren homeowners.",
      "10/10 would hire again.",
      "A perfect score on Angi.",
      "Rated excellent on Google.",
      "Near-perfect ratings on every platform.",
      "98% of reviewers recommend us.",
    ]) {
      expect({ body, n: hits(pageWith({ body }), "INV-9 rating-in-copy").length }).toEqual({ body, n: 1 });
    }
    // Accepted false blockers (ruling kk16).
    for (const body of ["5-star service.", "Five-star hotel standards on every job."]) {
      expect({ body, n: hits(pageWith({ body }), "INV-9 rating-in-copy").length }).toEqual({ body, n: 1 });
    }
  });

  it("KK16-P3b must stay passing", () => {
    for (const body of [
      "A 3.5 inch gutter.",
      "A 2.5 ton unit.",
      "Energy Star rated windows.",
      "Rated 4 for impact.",
      "A Class 4 impact rated shingle.",
      "Shingles rated for 130 mph winds.",
      "Leave us a review on Google.",
      "Read our reviews on Google.",
    ]) {
      expect({ body, n: hits(pageWith({ body }), "INV-9 rating-in-copy").length }).toEqual({ body, n: 0 });
    }
  });

  it("KK15-P1 must block at the gate: a claim number the record does not hold, in any string", () => {
    expect(hits(pageWith({ body: "Over 1,500 roofs replaced." }), "INV-9 number-not-on-record")).toHaveLength(1);
    expect(hits(pageWith({ signals: [{ value: "6", label: "technicians on staff", sourceField: "warranty" }] }), "INV-9 number-not-on-record")).toHaveLength(1);
    // The same words in an FAQ answer are the business's, and are read.
    const faq = (title: string, text: string): SitePage[] => [
      SitePage.parse({
        path: "/",
        title: "Acme Roofing",
        metaDescription: meta,
        sections: [{ kind: "faq", heading: "Questions we get", claims: [], items: [{ title, text, honest: true }] }],
      }),
    ];
    expect(hits(faq("How fast can you come?", "We are there in 2 hours."), "INV-9 number-not-on-record")).toHaveLength(1);
    // Contract 2 (ADR-0026): warranty is template-owned, so a term in model copy blocks.
    const contract2 = new Set(Object.keys(record).filter((k) => !["yearFounded", "warranty", "honors"].includes(k)));
    expect(hits(pageWith({ body: "10-year workmanship warranty." }), "INV-9 number-not-on-record", record, contract2)).toHaveLength(1);
  });

  it("KK15-P1 must pass at the gate: the customer's own question, and a term the record holds", () => {
    const faq: SitePage[] = [
      SitePage.parse({
        path: "/",
        title: "Acme Roofing",
        metaDescription: meta,
        sections: [{ kind: "faq", heading: "Questions we get", claims: [], items: [{ title: "I am two years behind. Is that too far?", text: "No. We catch up books that far behind.", honest: true }] }],
      }),
    ];
    expect(hits(faq, "INV-9 number-not-on-record")).toEqual([]);
    expect(hits(pageWith({ body: "10-year workmanship warranty." }), "INV-9 number-not-on-record")).toEqual([]);
  });
});

/**
 * KK17, ruling 2026-09-30 (sprint kk17): P3c at the gate, class (a) through
 * the gate with P1 on, and the fixtures with P1 on. Run 2026-09-30 on the
 * real clock (N1).
 */
describe("QA gate, kk17", () => {
  const record = BusinessFacts.parse({
    tenantId: "00000000-0000-0000-0000-000000000005",
    legalName: "Acme Roofing LLC",
    displayName: "Acme Roofing",
  });
  const meta = "Roof repair and replacement for homes on the east side of the city.";
  const pageWith = (body: string): SitePage[] => [
    SitePage.parse({ path: "/", title: "Acme Roofing", metaDescription: meta, sections: [{ kind: "hero", heading: "Roof repair", body, claims: [] }] }),
  ];
  const rule = (body: string, name: string) =>
    runQaGate(pageWith(body), record, undefined, undefined, "preview", {}).findings.filter((f) => f.rule === name).length;

  it("KK17-P3c must pass: a decimal with a unit is a measurement, a percentage needs of and reviewers", () => {
    for (const body of [
      "A 2.5 hour job on average.",
      "Our review of your roof takes 1.5 hours.",
      "We review every 2.5 ton unit.",
      "Rated 4.5 for fire resistance.",
      "98% humidity rots decks; we review attics each fall.",
    ]) {
      expect({ body, n: rule(body, "INV-9 rating-in-copy") }).toEqual({ body, n: 0 });
    }
  });

  it("KK17-P3c keeps blocking an invented statistic and the kk16 forms", () => {
    for (const body of ["9 out of 10 roofs we inspect need flashing work.", "98% of reviewers recommend us.", "4.9 on Google."]) {
      expect({ body, n: rule(body, "INV-9 rating-in-copy") }).toEqual({ body, n: 1 });
    }
  });

  it("KK17 switch-on: P1 is on by default, and all seven fixtures pass the gate with no finding", () => {
    expect(CLAIM_NUMBERS_ON_BY_DEFAULT).toBe(true);
    for (const { slug } of SAMPLE_FIXTURES) {
      const sample = loadSampleFixture(slug);
      const report = runQaGate(sample.pages, sample.facts, sample.plan.pack, sample.proof, "preview");
      expect({ slug, findings: report.findings }).toEqual({ slug, findings: [] });
    }
    // Vandenberg, the /site demo replay, after the kk17 hand edits and the
    // approved "$11,000 to $19,000" FAQ line.
    const dir = join(__dirname, "__fixtures__", "vandenberg-roofing");
    const vb = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    const vbPlan = SitePlan.parse(JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")));
    const vbProof = JSON.parse(readFileSync(join(dir, "proof.json"), "utf8")) as ProofFeed;
    const vbPages = readdirSync(join(dir, "pages"))
      .filter((n) => n.endsWith(".json") && !n.includes("hallucinated"))
      .map((n) => SitePage.parse(JSON.parse(readFileSync(join(dir, "pages", n), "utf8"))));
    const report = runQaGate(vbPages, vb, vbPlan.pack, vbProof, "preview");
    expect(report.findings).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("KK17 class (a) through the gate with P1 on: the business's age blocks on an empty record", () => {
    expect(rule("We are 30 years old.", "INV-9 number-not-on-record")).toBe(1);
    expect(rule("A roof that is 30 years old.", "INV-9 number-not-on-record")).toBe(0);
  });
});

/**
 * KK18, ruling 2026-09-30 (sprint kk18): E3b, F1b and the 98% pin, through
 * the full gate with its defaults (P1 on), against vandenberg's record. Run
 * 2026-09-30 on the real clock (N1).
 */
describe("QA gate, kk18", () => {
  const dir = join(__dirname, "__fixtures__", "vandenberg-roofing");
  const vb = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
  const meta = "Roof repair and replacement for homes on the east side of the city.";
  const page = (kind: "hero" | "financing", body: string): SitePage[] => [
    SitePage.parse({ path: "/", title: "Vandenberg Roofing", metaDescription: meta, sections: [{ kind, heading: "Roofs", body, claims: [] }] }),
  ];
  const numbers = (body: string, kind: "hero" | "financing" = "hero") =>
    runQaGate(page(kind, body), vb).findings.filter((f) => f.rule === "INV-9 number-not-on-record").length;
  const financing = (body: string, kind: "hero" | "financing" = "financing") =>
    runQaGate(page(kind, body), vb).findings.filter((f) => f.rule === "INV-9 unsupported-offer" && f.detail.includes("(financing_terms)")).length;

  it("KK18-E3b must block at the full gate: a 'your' sentence with a price, a duration or a term", () => {
    for (const body of [
      "Your new roof runs $9,500.",
      "Your repair: $450 to $900.",
      "Your new roof goes on in 1 day.",
      "Your repair is covered for 5 years.",
      "Your roof will be done in 3 days.",
      "Your neighbors paid $8,000 on average.",
      "Most of your neighbors saved 30%.",
    ]) {
      expect({ body, blocked: numbers(body) > 0 }).toEqual({ body, blocked: true });
    }
  });

  it("KK18-E3b must pass: advice to the reader, time only (narrowed by KK19-E3c and KK20-E3d)", () => {
    expect(numbers("Try doing it yourself for three months first.")).toBe(0);
    // Ruling kk20 (KK20-E3d): an accepted false blocker, no "yourself".
    expect(numbers("Wait 30 days before you paint new siding.")).toBeGreaterThan(0);
    // Ruling kk19 (KK19-E3c) returned this to an accepted false blocker: no "yourself", no "before you".
    expect(numbers("Give new caulk 2 days to cure.")).toBeGreaterThan(0);
  });

  it("KK18-F1b must block: a repayment period in a financing section or beside a credit word", () => {
    for (const body of [
      "84 months to pay.",
      "Spread it over 84 months.",
      "84-month financing.",
      "Up to 84 months.",
      "Take up to 84 months.",
      "Terms up to 84 months.",
      "Pay it off in 84 months.",
      "9.99% for 84 months.",
      "Finance your cleanup at $450 a month.",
      "A loan at $450 a month.",
    ]) {
      expect({ body, blocked: financing(body) > 0 }).toEqual({ body, blocked: true });
    }
    // Outside a financing section, the credit word carries it.
    for (const body of ["84 months to pay.", "84-month financing.", "Pay it off in 84 months.", "A 60-month term keeps it low."]) {
      expect({ body, blocked: financing(body, "hero") > 0 }).toEqual({ body, blocked: true });
    }
  });

  it("KK18-F1b must pass", () => {
    expect(financing("We use a third party lender: 9.99% APR, no money down, subject to credit approval.")).toBe(0);
    expect(financing("Most roofs last 20 to 25 years.", "hero")).toBe(0);
    expect(financing("Most roofs last 20 to 25 years. Financing is through a third party lender.")).toBe(0);
  });

  it("KK17-P3c pin: '98% positive reviews.' blocks at the gate with its defaults", () => {
    const report = runQaGate(page("hero", "98% positive reviews."), vb);
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.severity === "blocker" && f.detail.includes("98%"))).toBe(true);
  });
});

/**
 * KK19, ruling 2026-09-30 (sprint kk19): E3c and F1c through the full gate
 * with its defaults. Run 2026-09-30 on the real clock (N1).
 */
describe("QA gate, kk19", () => {
  const fixture = (slug: string) => BusinessFacts.parse(JSON.parse(readFileSync(join(__dirname, "__fixtures__", slug, "facts.json"), "utf8")));
  const vb = fixture("vandenberg-roofing");
  const birch = fixture("birchcombe-cabinet-works");
  const meta = "Roof repair and replacement for homes on the east side of the city.";
  const hero = (body: string, kind: "hero" | "financing" = "hero"): SitePage[] => [
    SitePage.parse({ path: "/", title: "Vandenberg Roofing", metaDescription: meta, sections: [{ kind, heading: "Roofs", body, claims: [] }] }),
  ];
  const faq = (text: string): SitePage[] => [
    SitePage.parse({
      path: "/",
      title: "Vandenberg Roofing",
      metaDescription: meta,
      sections: [{ kind: "faq", heading: "Questions", claims: [], items: [{ title: "Can I pay over time?", text, honest: true }] }],
    }),
  ];
  const numbers = (pages: SitePage[], f: BusinessFacts = vb) => runQaGate(pages, f).findings.filter((x) => x.rule === "INV-9 number-not-on-record").length;
  const financing = (pages: SitePage[]) =>
    runQaGate(pages, vb).findings.filter((x) => x.rule === "INV-9 unsupported-offer" && x.detail.includes("(financing_terms)")).length;

  it("KK19-E3c must block: a business's lead time is not advice", () => {
    for (const body of [
      "Allow 3 days for the install.",
      "Plan on 2 days for most roofs.",
      "Allow 6 to 8 weeks for custom cabinets.",
      "Plan on 6 weeks for your kitchen.",
      "Wait 6 weeks for delivery.",
      "Wait 2 days for your estimate.",
      "Check back in 2 days for your quote.",
    ]) {
      expect({ body, blocked: numbers(hero(body)) > 0 }).toEqual({ body, blocked: true });
    }
    expect(numbers(hero("Allow 6 to 8 weeks for custom cabinets."), birch)).toBeGreaterThan(0);
  });

  it("KK19-E3c must pass, as KK20-E3d leaves it: 'yourself' only", () => {
    expect(numbers(hero("Try doing it yourself for three months first."))).toBe(0);
    // Ruling kk20 (KK20-E3d): accepted false blockers, the "before/until you" branch is gone.
    for (const body of ["Wait 30 days before you paint new siding.", "Let it cure 2 days until you walk on it."]) {
      expect({ body, blocked: numbers(hero(body)) > 0 }).toEqual({ body, blocked: true });
    }
  });

  it("KK20-E3d must block: a business's lead time with 'you' after it", () => {
    for (const [body, f] of [
      ["Your cabinets arrive 6 weeks after you order.", birch],
      ["Expect 3 days of work while you are away.", vb],
      ["Allow 6 weeks for delivery before you schedule the install.", birch],
    ] as const) {
      expect({ body, blocked: numbers(hero(body), f) > 0 }).toEqual({ body, blocked: true });
    }
  });

  it("KK19-F1c must block: a repayment period the financing record holds, anywhere", () => {
    for (const body of ["Spread it over 84 months.", "Up to 84 months.", "Take up to 84 months.", "Terms up to 84 months.", "9.99% for 84 months.", "84 mos. to pay."]) {
      expect({ body, hero: financing(hero(body)) > 0, faq: financing(faq(`Yes. ${body}`)) > 0 }).toEqual({ body, hero: true, faq: true });
    }
  });

  it("KK19-F1c must pass", () => {
    expect(financing(hero("Most roofs last 20 to 25 years."))).toBe(0);
    expect(financing(hero("We use a third party lender: 9.99% APR, no money down, subject to credit approval.", "financing"))).toBe(0);
    expect(financing(hero("Rates hold for 30 days.", "financing"))).toBe(0);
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
