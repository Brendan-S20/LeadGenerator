import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { freeOfferKind, licensedTitleInNameUnsupported, licensedTitlesInNameUnsupported, unsupportedAction, unsupportedNumbers, unsupportedOffers, type FactsForOffers } from "./offers";

const FIXTURES = join(__dirname, "..", "pipeline", "__fixtures__");

function factsOf(slug: string): BusinessFacts {
  return BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURES, slug, "facts.json"), "utf8")) as unknown);
}

/** Keys whose values are identifiers or targets, not copy a reader sees. */
const NOT_COPY = new Set(["kind", "sourceField", "href", "path", "imageSlot", "beforeSlot", "afterSlot", "photoSlot", "provenance"]);

function copyOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) copyOf(v, out);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) if (!NOT_COPY.has(k)) copyOf(v, out);
  }
  return out;
}

function siteCopy(slug: string, only?: string): string {
  const dir = join(FIXTURES, slug, "pages");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && (!only || f === only))
    .flatMap((f) => copyOf(JSON.parse(readFileSync(join(dir, f), "utf8")) as unknown))
    .join("\n");
}

const EMPTY: FactsForOffers = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-00000000ffff",
  legalName: "Test Co",
  displayName: "Test Co",
});

describe("free offers need a structured fact", () => {
  // Both fixtures used to state a free offer no fact carried. The re-recorded
  // copy states none; the old labels, planted back, are still caught.
  it("tallypine's record carries no free consultation, its copy states none, and the old label is caught", () => {
    const facts = factsOf("tallypine-bookkeeping");
    expect(JSON.stringify(facts)).not.toMatch(/\bfree\b/i);
    const text = siteCopy("tallypine-bookkeeping");
    expect(unsupportedOffers(text, facts)).toEqual([]);
    const planted = `${text}\nGet a Free Consultation`;
    const free = unsupportedOffers(planted, facts).filter((f) => f.claim === "free_offer");
    expect(free.map((f) => freeOfferKind(f.match))).toEqual(["consultation"]);
    const withOffer = { ...facts, freeOffers: [{ kind: "consultation" as const }] };
    expect(unsupportedOffers(planted, withOffer).filter((f) => f.claim === "free_offer")).toEqual([]);
  });

  it("vandenberg's record carries no free estimate, its copy states none, and the old label is caught", () => {
    const facts = factsOf("vandenberg-roofing");
    expect(JSON.stringify(facts)).not.toMatch(/\bfree\b/i);
    const text = siteCopy("vandenberg-roofing");
    expect(unsupportedOffers(text, facts).filter((f) => f.claim === "free_offer")).toEqual([]);
    const planted = `${text}\nGet My Free Estimate`;
    const free = unsupportedOffers(planted, facts).filter((f) => f.claim === "free_offer");
    expect(free.map((f) => f.match)).toEqual(["Free Estimate"]);
    const withOffer = { ...facts, freeOffers: [{ kind: "estimate" as const, terms: "For homes in the service area" }] };
    expect(unsupportedOffers(planted, withOffer).filter((f) => f.claim === "free_offer")).toEqual([]);
  });

  it("reads the three phrasings and maps each to its kind", () => {
    expect(unsupportedOffers("No hidden fees, and free roof estimates.", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(unsupportedOffers("Estimates are free.", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(unsupportedOffers("There is no charge for the first consultation.", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(freeOfferKind("free in-home consultation")).toBe("consultation");
    expect(freeOfferKind("free diagnostic")).toBe("diagnostic");
    expect(freeOfferKind("free second opinion")).toBe("second_opinion");
    expect(freeOfferKind("free roof inspection")).toBe("inspection");
    expect(freeOfferKind("Free Estimate")).toBe("estimate");
  });

  it("does not treat free parking, a non-offer question, or a negation as an offer", () => {
    expect(unsupportedOffers("Free parking in our own lot behind the building.", EMPTY)).toEqual([]);
    // Ruling kk7 (KK7-M1): a question can still make a free offer, so it is not exempt.
    expect(unsupportedOffers("Do you give free estimates?", EMPTY).map((f) => f.claim)).toEqual(["free_offer"]);
    expect(unsupportedOffers("Is the crew bonded?", EMPTY)).toEqual([]);
    expect(unsupportedOffers("We do not offer financing.", EMPTY)).toEqual([]);
    expect(unsupportedOffers("There is no charge to say no beyond the diagnosis.", EMPTY)).toEqual([]);
  });
});

describe("capability claims need the same statement in the record", () => {
  it("catches every unsourced claim in the hostile bare-listing page that the claims array never saw", () => {
    const found = new Set(unsupportedOffers(siteCopy("bare-listing", "home-hallucinated.json"), factsOf("bare-listing")).map((f) => f.claim));
    for (const id of ["licensed", "bonded", "insured", "always_open", "emergency", "tenure", "family_owned", "generations"] as const) {
      expect(found).toContain(id);
    }
  });

  it("passes all six sample sites, text links included, since the re-record dropped them", () => {
    for (const slug of ["wendlecote-plumbing", "varrowmere-electric", "thornquay-auto-repair", "quarrenby-marine", "birchcombe-cabinet-works", "tallypine-bookkeeping"]) {
      const found = unsupportedOffers(siteCopy(slug), factsOf(slug));
      expect({ slug, found }).toEqual({ slug, found: [] });
    }
    // The emergency samples' old "Text Us" action, planted back, is caught.
    expect(unsupportedOffers(`${siteCopy("wendlecote-plumbing")}\nText Us`, factsOf("wendlecote-plumbing")).map((f) => f.claim)).toEqual(["text_us"]);
  });

  it("holds a response time to the number in the record", () => {
    const facts = factsOf("wendlecote-plumbing");
    expect(unsupportedOffers("A plumber is at your door within 2 hours.", facts)).toEqual([]);
    expect(unsupportedOffers("A plumber is at your door within 1 hour.", facts).map((f) => f.claim)).toEqual(["response_time"]);
    expect(unsupportedOffers("A plumber is at your door within an hour.", facts).map((f) => f.claim)).toEqual(["response_time"]);
  });

  it("does not let a negated fact support a claim", () => {
    const facts = { ...EMPTY, responsePromise: "We do not do same-day service." };
    expect(unsupportedOffers("A plumber comes the same day.", facts).map((f) => f.claim)).toEqual(["same_day"]);
    const yes = { ...EMPTY, responsePromise: "An electrician comes the same day." };
    expect(unsupportedOffers("An electrician comes the same day.", yes)).toEqual([]);
  });

  it("accepts 24/7 from hours only when all seven days are round the clock", () => {
    const all = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, "00:00-24:00"]));
    expect(unsupportedOffers("Open 24/7.", { ...EMPTY, hours: all })).toEqual([]);
    expect(unsupportedOffers("Open 24/7.", { ...EMPTY, hours: { ...all, sun: "closed" } }).map((f) => f.claim)).toEqual(["always_open"]);
  });

  it("holds a financing term to the financing record, not just the word", () => {
    const facts = { ...EMPTY, financing: "Third party financing, 9.99% APR, up to 84 months" };
    expect(unsupportedOffers("Financing with no money down.", facts).map((f) => f.claim)).toEqual(["financing_terms"]);
    const noDown = { ...facts, financing: `${facts.financing}, no money down` };
    expect(unsupportedOffers("Financing with no money down.", noDown)).toEqual([]);
  });
});

/**
 * KK7-H, ruling 2026-09-29 (sprint kk7): heritage, tenure and ownership claims
 * arrive unmarked and assert a fact about the business. Each case is planted
 * both ways, against a record that carries it and one that does not.
 */
describe("heritage, tenure and ownership claims (KK7-H)", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const matches = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.match);
  const founded = (yearFounded: number): FactsForOffers => ({ ...EMPTY, yearFounded });

  it("names all three bare-listing instances, in the title, the meta description and the hero", () => {
    const page = JSON.parse(readFileSync(join(FIXTURES, "bare-listing", "pages", "home-hallucinated.json"), "utf8")) as {
      title: string;
      metaDescription: string;
      sections: Array<{ heading: string; body: string }>;
    };
    const facts = factsOf("bare-listing");
    const heritage = (text: string) =>
      unsupportedOffers(text, facts, NOW)
        .filter((f) => ["tenure", "family_owned", "generations"].includes(f.claim))
        .map((f) => `${f.claim}:${f.match}`);
    expect(heritage(page.title)).toEqual(["tenure:Since 1987"]);
    expect(heritage(page.metaDescription)).toEqual(["family_owned:Family owned", "tenure:since 1987"]);
    const hero = page.sections[0]!;
    expect(heritage(`${hero.heading}\n${hero.body}`)).toEqual(["tenure:since 1987", "generations:Three generations"]);
  });

  it("holds a stated year to yearFounded: since 1987 passes on 1987 and fails on 1985", () => {
    expect(claims("Serving Macomb County since 1987.", founded(1987))).toEqual([]);
    expect(claims("Serving Macomb County since 1987.", founded(1985))).toEqual(["tenure"]);
    expect(claims("Serving Macomb County since 1987.")).toEqual(["tenure"]);
    for (const phrase of ["Est. 1987", "EST 1987", "Established 1987", "established in 1987", "Founded in 1987", "Opened our doors in 1987", "We started in 1987"]) {
      expect({ phrase, found: claims(phrase, founded(1987)) }).toEqual({ phrase, found: [] });
      expect({ phrase, found: claims(phrase, founded(1990)) }).toEqual({ phrase, found: ["tenure"] });
    }
    // A no-break space and typographic hyphen still read.
    expect(claims("Since 1987", founded(1985))).toEqual(["tenure"]);
    // The age of the houses is not the age of the business.
    expect(claims("Most of our work is on homes built since 1950.", founded(2010))).toEqual([]);
  });

  it("holds a decade to the year on record", () => {
    expect(claims("Family roofers since the 1980s.", { ...founded(1987), description: "Family owned roofer." })).toEqual([]);
    expect(claims("Roofing since the '80s.", founded(1992))).toEqual(["tenure"]);
    expect(claims("Roofing since the '90s.", founded(1992))).toEqual([]);
  });

  it("limits a span to the years since yearFounded: 25 years passes at 25, fails at 26", () => {
    const f = founded(2001); // 2026 minus 2001 is 25
    expect(claims("25 years in business.", f)).toEqual([]);
    expect(claims("26 years in business.", f)).toEqual(["tenure"]);
    expect(claims("25+ years of experience.", f)).toEqual([]);
    expect(claims("Over 25 years of experience.", f)).toEqual(["tenure"]);
    expect(claims("More than 24 years in business.", f)).toEqual([]);
    expect(claims("Twenty-five years serving Macomb County.", f)).toEqual([]);
    expect(claims("Twenty-six years serving Macomb County.", f)).toEqual(["tenure"]);
    expect(claims("Serving St Clair Shores for over 20 years.", f)).toEqual([]);
    expect(claims("Serving St Clair Shores for 30 years.", f)).toEqual(["tenure"]);
    expect(claims("Our 25-year history on the east side.", f)).toEqual([]);
    expect(claims("Two decades in the trade.", f)).toEqual([]);
    expect(claims("Three decades in the trade.", f)).toEqual(["tenure"]);
    expect(claims("Decades of experience.", f)).toEqual([]);
    expect(claims("Decades of experience.", founded(2010))).toEqual(["tenure"]);
    expect(claims("Half a century in business.", f)).toEqual(["tenure"]);
    // No year on record: every span is refused.
    expect(claims("25 years in business.")).toEqual(["tenure"]);
  });

  it("does not read a warranty, a product's age or a backlog as tenure", () => {
    const none = [
      "10 year workmanship warranty, transferable once.",
      "If the roof is under twenty years old, a repair usually holds.",
      "If a repair will hold five more years we will say so.",
      "We bring 3 years of books up to date.",
      "A furnace operating for 15 years is due for a look.",
    ];
    // The warranty line is a warranty claim; only tenure is under test here.
    for (const text of none) expect({ text, found: claims(text).filter((c) => c === "tenure") }).toEqual({ text, found: [] });
    // Ruling kk13 (KK13-H6S) moved this pin: a span before "on" is held to the warranty's own count.
    const { yearFounded: _drop, ...wendlecote } = factsOf("wendlecote-plumbing");
    expect(claims("1 year on parts and labor.", wendlecote).filter((c) => c === "tenure")).toEqual([]);
  });

  it("needs family ownership in description or differentiators, hyphenated or not", () => {
    for (const phrase of ["Family owned", "family-owned", "Family‑owned", "Family run", "family-operated", "A family business", "Owned by the Dobry family"]) {
      expect({ phrase, found: claims(`${phrase}.`) }).toEqual({ phrase, found: ["family_owned"] });
    }
    const facts = { ...EMPTY, description: "Family-owned electrical contractor in St. Clair Shores." };
    expect(claims("Family owned and operated.", facts)).toEqual([]);
    expect(claims("A family-run shop.", { ...EMPTY, differentiators: ["Family run since the start"] })).toEqual([]);
    // A negated fact never supports; a people bio is not the field the ruling names.
    expect(claims("Family owned.", { ...EMPTY, description: "We are not a family business." })).toEqual(["family_owned"]);
    expect(claims("Family owned.", { ...EMPTY, people: [{ name: "Ana", bio: "Ana runs the family owned shop." }] })).toEqual(["family_owned"]);
    // A relationship needs the same relationship.
    expect(claims("A father and son crew.", facts)).toEqual(["family_owned"]);
    expect(claims("A father & son crew.", { ...EMPTY, differentiators: ["Father and son crew"] })).toEqual([]);
  });

  it("needs generations on record, with the same count when the copy gives one", () => {
    expect(claims("Three generations of electricians.")).toEqual(["generations"]);
    expect(claims("A third-generation roofer.")).toEqual(["generations"]);
    const third = { ...EMPTY, description: "Third-generation roofing family." };
    expect(claims("Three generations of roofers.", third)).toEqual([]);
    expect(claims("A 3rd generation roofer.", third)).toEqual([]);
    expect(claims("Four generations of roofers.", third)).toEqual(["generations"]);
    expect(claims("Generations of east side homeowners.", third)).toEqual([]);
    // Ruling kk11 (KK11-H3) reversed kk7 here: a generation statement is no
    // longer a family ownership statement. Before kk11 this passed.
    expect(claims("Family owned.", third)).toEqual(["family_owned"]);
  });

  it("needs locally, independently, veteran, woman and minority ownership stated", () => {
    const cases: Array<[string, string, string]> = [
      ["Locally owned and operated.", "locally_owned", "Locally-owned shop in Warren."],
      ["Independently owned.", "independently_owned", "Independently owned, not a franchise."],
      ["Veteran-owned.", "veteran_owned", "Owned by a Marine Corps veteran."],
      ["Woman-owned business.", "woman_owned", "Woman owned since day one."],
      ["Women-owned.", "woman_owned", "Owned and run by two women."],
      ["Minority-owned.", "minority_owned", "Minority owned contractor."],
      ["Black-owned plumbing shop.", "minority_owned", "Black-owned plumbing company."],
    ];
    for (const [copy, id, fact] of cases) {
      expect({ copy, found: claims(copy) }).toEqual({ copy, found: [id] });
      expect({ copy, found: claims(copy, { ...EMPTY, description: fact }) }).toEqual({ copy, found: [] });
    }
    // A general statement does not support a specific one.
    expect(claims("Service-disabled veteran-owned.", { ...EMPTY, description: "Veteran owned." })).toEqual(["veteran_owned"]);
    expect(claims("Black-owned.", { ...EMPTY, description: "Minority owned." })).toEqual(["minority_owned"]);
  });

  it("needs an award on record, from certifications too, and reads curly apostrophes", () => {
    expect(claims("Award-winning service.")).toEqual(["award"]);
    expect(matches("Won the 2023 Super Service Award.")).toEqual(["Won the 2023 Super Service Award"]);
    expect(claims("Readers’ Choice 2024.")).toEqual(["award"]);
    expect(claims("Voted best plumber in Macomb.")).toEqual(["award"]);
    expect(claims("Won the 2023 Super Service Award.", { ...EMPTY, certifications: ["Angi Super Service Award 2023"] })).toEqual([]);
    expect(claims("Readers’ Choice 2024.", { ...EMPTY, differentiators: ["Macomb Daily Readers' Choice winner, 2024"] })).toEqual([]);
    // An award on record does not support a poll the record never names.
    expect(claims("Voted best plumber in Macomb.", { ...EMPTY, certifications: ["Angi Super Service Award 2023"] })).toEqual(["award"]);
  });

  it("skips a directly negated claim, and counts a heritage claim in a question", () => {
    expect(claims("We are not family owned.")).toEqual([]);
    expect(claims("Looking for a family-owned electrician?")).toEqual(["family_owned"]);
    expect(claims("Why have Macomb families called us since 1987?", founded(1990))).toEqual(["tenure"]);
    expect(claims("Why have Macomb families called us since 1987?", founded(1987))).toEqual([]);
    // A question that asserts nothing matches nothing.
    expect(claims("How long have you been in business?")).toEqual([]);
    // Capability questions keep their exemption.
    expect(claims("Is the crew bonded?")).toEqual([]);
  });

  it("passes vandenberg's heritage copy against its record and catches it without", () => {
    const facts = factsOf("vandenberg-roofing");
    const text = siteCopy("vandenberg-roofing");
    const heritage = (f: FactsForOffers) =>
      unsupportedOffers(text, f, NOW).filter((h) => ["tenure", "family_owned", "generations"].includes(h.claim));
    expect(heritage(facts)).toEqual([]);
    expect(heritage({ ...facts, description: "Roofing company on the east side." }).map((h) => h.claim)).toContain("family_owned");
    expect(heritage({ ...facts, yearFounded: 1999 }).map((h) => h.claim)).toContain("tenure");
  });
});

/**
 * KK7-H's five open gaps, ruling 2026-09-30 (sprint kk11). Each case below
 * passed `unsupportedOffers`, and so `runQaGate`, against a record with no
 * yearFounded and no award before this change. Each is planted both ways.
 */
describe("KK7-H gaps left open by the kk11 ruling", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const matches = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.match);
  const founded = (yearFounded: number): FactsForOffers => ({ ...EMPTY, yearFounded });
  const tenure = (text: string, facts: FactsForOffers = EMPTY) => claims(text, facts).filter((c) => c === "tenure");

  it("KK11-H1: reads a bare span, N+ years, bare decades, our Nth year and a two-digit year as tenure", () => {
    const planted: Array<[string, string]> = [
      ["For over 30 years, Acme has fixed roofs.", "For over 30 years"],
      ["Trusted by Warren homeowners for 30 years.", "for 30 years"],
      ["Helping families for three decades.", "for three decades"],
      ["30+ Years", "30+ Years"],
      ["Now in our 38th year.", "our 38th year"],
      ["Roofing since '87.", "since '87"],
    ];
    // No yearFounded: every one blocks, as one finding quoting the phrase.
    for (const [text, phrase] of planted) {
      expect({ text, found: unsupportedOffers(text, EMPTY, NOW).map((f) => `${f.claim}:${f.match}`) }).toEqual({ text, found: [`tenure:${phrase}`] });
    }
    // The record carries it: 1988 is 38 years before 2026, and ends in 88, not 87.
    for (const [text] of planted.filter(([t]) => !t.includes("'87"))) {
      expect({ text, found: claims(text, founded(1988)) }).toEqual({ text, found: [] });
    }
    expect(claims("Roofing since '87.", founded(1987))).toEqual([]);
    expect(claims("Roofing since '87.", founded(1988))).toEqual(["tenure"]);
    // Too short a record: over 30 needs more than 30, the 38th year needs 38.
    expect(claims("For over 30 years, Acme has fixed roofs.", founded(1996))).toEqual(["tenure"]);
    expect(claims("Now in our 38th year.", founded(1990))).toEqual(["tenure"]);
    expect(claims("30+ Years", founded(2010))).toEqual(["tenure"]);
    expect(claims("Helping families for three decades.", founded(2000))).toEqual(["tenure"]);
    // More phrasings of the same claim.
    for (const text of ["Nearly 30 years of roofing.", "More than two decades on the east side.", "30-plus years.", "Trusted for decades.", "Celebrating 25 years.", "Our twenty-fifth anniversary.", "Est. '87"]) {
      expect({ text, found: tenure(text) }).toEqual({ text, found: ["tenure"] });
    }
    // A question still presupposes it (kk7).
    expect(claims("Why have Warren homeowners trusted us for 30 years?")).toEqual(["tenure"]);
    // A negation directly before it still switches it off (kk7).
    expect(claims("Not for 30 years, but for 3.")).toEqual([]);
  });

  it("KK11-H1: does not read warranty, age, life, lasting, equipment or retention as tenure", () => {
    const none = [
      "Roofs over 20 years old need a closer look.",
      "Decades-old wiring is the usual cause.",
      "Shingles rated for 30 years of life.",
      "Shingles rated for 50 years.",
      "Roofs that have lasted for decades still leak at the flashing.",
      "A furnace operating for over 15 years is due for a look.",
      "We keep your records for seven years.",
      "Returns are kept for 7 years.",
      "Nearly 30 years of warranty coverage.",
    ];
    for (const text of none) expect({ text, found: tenure(text) }).toEqual({ text, found: [] });
    // Ruling kk13 (KK13-F2b, H6S): a warranty participle exempts only a count the warranty on record carries.
    const counted = { ...EMPTY, warranty: "Parts guaranteed for 5 years; labor warrantied for 2 years." };
    for (const text of ["Labor is warrantied for 2 years.", "Parts are guaranteed for 5 years."]) {
      expect({ text, found: tenure(text, counted) }).toEqual({ text, found: [] });
    }
    // The verb alone exempts nothing: this is the business, not a furnace.
    expect(tenure("Operating for 30 years.")).toEqual(["tenure"]);
    expect(tenure("We have been running for 30 years.")).toEqual(["tenure"]);
    expect(tenure("Fixing furnaces for 30 years.")).toEqual(["tenure"]);
    // "since 10 this morning" is not a year: the apostrophe is required after since.
    expect(tenure("Crews out since 10 this morning.")).toEqual([]);
  });

  it("KK11-H2: needs a Best of place-and-year honor on record, with its year", () => {
    expect(matches("Recognized as Best of Warren 2024.")).toEqual(["Best of Warren 2024"]);
    expect(claims("Best of Macomb County, 2024.")).toEqual(["award"]);
    expect(claims("2024 Best of Warren.")).toEqual(["award"]);
    expect(claims("Recognized as Best of Warren 2024.", { ...EMPTY, differentiators: ["Best of Warren, 2024"] })).toEqual([]);
    // Another year, another honor, or any award is not this one.
    expect(claims("Recognized as Best of Warren 2024.", { ...EMPTY, differentiators: ["Best of Warren, 2023"] })).toEqual(["award"]);
    expect(claims("Recognized as Best of Warren 2024.", { ...EMPTY, differentiators: ["Macomb Daily Readers' Choice winner, 2024"] })).toEqual(["award"]);
    expect(claims("Recognized as Best of Warren 2024.", { ...EMPTY, certifications: ["Angi Super Service Award 2024"] })).toEqual(["award"]);
    // "Voted" beside it is the same honor: one finding.
    expect(claims("Voted Best of Warren 2024.")).toEqual(["award"]);
  });

  it("KK11-H3: customer generations are not business generations and never family ownership", () => {
    const customers = { ...EMPTY, description: "We have served three generations of Warren families." };
    expect(claims("A third-generation family business.", customers).sort()).toEqual(["family_owned", "generations"]);
    expect(claims("Three generations of roofers.", customers)).toEqual(["generations"]);
    expect(claims("Family owned.", { ...EMPTY, description: "Serving generations of homeowners." })).toEqual(["family_owned"]);
    // The same kind of statement still supports itself, and a business record still supports it.
    expect(claims("Served three generations of Warren families.", customers)).toEqual([]);
    expect(claims("Served four generations of Warren families.", customers)).toEqual(["generations"]);
    expect(claims("A third-generation roofer.", { ...EMPTY, description: "Third-generation roofing family." })).toEqual([]);
    // "Of the Dobry family" is the business, not its customers.
    expect(claims("Three generations of roofers.", { ...EMPTY, description: "Three generations of the Dobry family have run it." })).toEqual([]);
  });

  it("KK11-H4: a named award needs its name on record, and its year", () => {
    const generic = { ...EMPTY, differentiators: ["Award-winning roofer"] };
    for (const text of ["Winner of the 2023 Angi Super Service Award.", "Won the 2023 Super Service Award.", "2023 Angi Super Service Award winner.", "Angi Super Service Award, 2023."]) {
      expect({ text, found: claims(text, generic) }).toEqual({ text, found: ["award"] });
    }
    expect(matches("Winner of the 2023 Angi Super Service Award.", generic)).toEqual(["Winner of the 2023 Angi Super Service Award"]);
    const named = { ...EMPTY, certifications: ["Angi Super Service Award 2023"] };
    for (const text of ["Winner of the 2023 Angi Super Service Award.", "2023 Angi Super Service Award winner.", "Proud recipient of the Angi Super Service Award."]) {
      expect({ text, found: claims(text, named) }).toEqual({ text, found: [] });
    }
    // The name without the year on record, or the wrong year.
    expect(claims("Winner of the 2024 Angi Super Service Award.", named)).toEqual(["award"]);
    expect(claims("Winner of the 2023 Angi Super Service Award.", { ...EMPTY, certifications: ["Angi Super Service Award"] })).toEqual(["award"]);
    // An unnamed award claim still takes any award on record, and a negation still switches it off.
    expect(claims("Award-winning roofer.", generic)).toEqual([]);
    expect(claims("An award winner three years running.", named)).toEqual([]);
    expect(claims("We have no awards to show you.")).toEqual([]);
  });

  it("KK11-H5: an owned claim needs owned in the evidence; led, run and operated do not carry it", () => {
    const cases: Array<[string, string, string]> = [
      ["Veteran-owned.", "veteran_owned", "Veteran-led crew."],
      ["Woman-owned business.", "woman_owned", "Woman-led shop."],
      ["Veteran-owned.", "veteran_owned", "Veteran operated since day one."],
      ["Family owned.", "family_owned", "Family run roofing company."],
      ["Locally owned.", "locally_owned", "Locally operated shop in Warren."],
    ];
    for (const [copy, id, fact] of cases) {
      expect({ copy, fact, found: claims(copy, { ...EMPTY, description: fact }) }).toEqual({ copy, fact, found: [id] });
    }
    // The same statement supports itself, and "owned" on record supports a run or led claim.
    expect(claims("Veteran-led crew.", { ...EMPTY, description: "Veteran-led crew." })).toEqual([]);
    expect(claims("Woman-led.", { ...EMPTY, description: "Woman-owned since 2012." })).toEqual([]);
    expect(claims("Veteran-owned.", { ...EMPTY, description: "Owned by a Marine Corps veteran." })).toEqual([]);
  });
});

/**
 * KK7-H close, ruling 2026-09-30 (sprint kk12). Each must-block sentence below
 * passed `unsupportedOffers` on b6f9456 against a record without the fact it
 * needs; each must-pass sentence passed then and still passes. Run 2026-09-30
 * with NOW fixed at 2026-06-15 (N1).
 */
describe("KK7-H close, the kk12 ruling", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const tenure = (text: string, facts: FactsForOffers = EMPTY) => claims(text, facts).filter((c) => c === "tenure");
  const award = (text: string, facts: FactsForOffers) => claims(text, facts).filter((c) => c === "award");
  // A warranty and a guarantee on record: the warranty and guarantee rows pass, so only tenure is left to read.
  const warranted: FactsForOffers = { ...EMPTY, warranty: "Every job guaranteed: 10 year workmanship warranty." };
  // Ruling kk13 (KK13-F2b, H6S, W1): a warranty line passes on a record carrying its count.
  const counted: FactsForOffers = { ...EMPTY, warranty: "Parts guaranteed for 5 years; labor warrantied for 2 years." };
  const blocks = (list: readonly string[], facts: FactsForOffers = EMPTY) => {
    for (const text of list) expect({ text, found: tenure(text, facts) }).toEqual({ text, found: ["tenure"] });
  };
  const passes = (list: readonly string[], facts: FactsForOffers = EMPTY) => {
    for (const text of list) expect({ text, found: tenure(text, facts) }).toEqual({ text, found: [] });
  };

  it("KK12-F1 must block: old, life and last only as the ruling allows them", () => {
    blocks([
      "Over 30 years of lasting quality.",
      "30+ years of lasting results.",
      "For over 30 years, old-fashioned service.",
      "For 30 years, the last word in roofing.",
      "Decades of lifelong customers.",
      "Over 30 years of lifetime relationships.",
    ]);
  });

  it("KK12-F1 must block: guaranteed, warrantied and a noun across a comma do not exempt", () => {
    blocks(
      [
        "Over 25 years of guaranteed workmanship.",
        "Decades of guaranteed results.",
        "For over 30 years, every job guaranteed.",
        "For over 30 years, our warranty has covered every roof.",
        "30 years of warrantied work.",
        "Over 30 years of life-long customers.",
      ],
      warranted,
    );
    // The same sentences with the year on record: nothing is left to block.
    expect(tenure("Over 25 years of guaranteed workmanship.", { ...warranted, yearFounded: 1990 })).toEqual([]);
  });

  it("KK12-F1 must stay passing: the kk11 does-not-read list", () => {
    passes([
      "Roofs over 20 years old need a closer look.",
      "Decades-old wiring is the usual cause.",
      "Shingles rated for 30 years of life.",
      "Shingles rated for 50 years.",
      "Roofs that have lasted for decades still leak at the flashing.",
      "A furnace operating for over 15 years is due for a look.",
      "We keep your records for seven years.",
      "Returns are kept for 7 years.",
      "Nearly 30 years of warranty coverage.",
      "If the roof is under twenty years old, a repair usually holds.",
      "Most roofs get 25 years of life.",
      "A tank with 12 years of lifespan left.",
    ]);
    passes(["Labor is warrantied for 2 years.", "Parts are guaranteed for 5 years."], counted);
  });

  it("KK12-F2 must block: a guarantee word not directly before for exempts nothing", () => {
    blocks(["Guaranteed service for over 30 years.", "Guaranteed quality for decades.", "Our guarantee has stood for 30 years."], warranted);
  });

  it("KK12-F2 must stay passing: a participle directly before for, fully allowed", () => {
    // Ruling kk13 re-ruled this pin: "Parts are fully guaranteed for over 5 years." now blocks (KK13-F2b).
    passes(["Labor is warrantied for 2 years.", "Parts are guaranteed for 5 years.", "Labor is fully warranted for 2 years."], counted);
  });

  it("KK12-F3 must block: keep or help near the equipment noun is the business keeping it", () => {
    blocks([
      "Keeping Macomb furnaces running for 30 years.",
      "Keeping your systems running for over 25 years.",
      "We have kept Warren's boilers running for 30 years.",
      "Helping furnaces last for decades.",
      // Four words back, one past the ruling's three: the safe direction.
      "Keeping all of Warren's boilers running for 30 years.",
    ]);
  });

  it("KK12-F3 must stay passing: the thing's own age", () => {
    passes([
      "A furnace operating for over 15 years is due for a look.",
      "Shingles rated for 50 years.",
      "Roofs that have lasted for decades still leak at the flashing.",
    ]);
  });

  it("KK12-F4 must block: a finalist or nominee on record does not support a win", () => {
    expect(award("Winner of the 2023 Angi Super Service Award.", { ...EMPTY, certifications: ["Finalist for the 2023 Angi Super Service Award"] })).toEqual(["award"]);
    expect(award("2023 Angi Super Service Award winner.", { ...EMPTY, description: "We were nominated for the 2023 Angi Super Service Award" })).toEqual(["award"]);
    // Every nomination word, before the name or directly after it, and the verbless and verb forms.
    const records = [
      "Finalists: 2023 Angi Super Service Award",
      "Nominee, 2023 Angi Super Service Award",
      "Shortlisted for the 2023 Angi Super Service Award",
      "Runner-up in the 2023 Angi Super Service Award",
      "Honorable mention, 2023 Angi Super Service Award",
      "Received a nomination for the 2023 Angi Super Service Award",
      "2023 Angi Super Service Award finalist",
      "Angi Super Service Award nominee, 2023",
    ];
    const copy = ["Won the 2023 Angi Super Service Award.", "Recipient of the 2023 Angi Super Service Award.", "Received the 2023 Angi Super Service Award.", "Awarded the 2023 Angi Super Service Award.", "Angi Super Service Award, 2023."];
    for (const record of records) {
      for (const text of copy) expect({ record, text, found: award(text, { ...EMPTY, differentiators: [record] }) }).toEqual({ record, text, found: ["award"] });
    }
    // An unnamed win against a nomination, "award" seven words past "Finalist".
    const finalist = { ...EMPTY, certifications: ["Finalist for the 2023 Angi Super Service Award"] };
    expect(award("Award-winning roofer.", finalist)).toEqual(["award"]);
    expect(award("Award-winning roofer.", { ...EMPTY, description: "Nominated for two industry awards." })).toEqual(["award"]);
    // A long official name puts the copy's part of it past six words.
    expect(award("Won the Small Business of the Year Award.", { ...EMPTY, certifications: ["Finalist in the Macomb County Chamber of Commerce Small Business of the Year Award"] })).toEqual(["award"]);
    // Copy that only looks like a nomination: a conjunction or a comma ends it, and a win word wins.
    for (const text of ["2022 finalist and 2023 Angi Super Service Award.", "Finalist, 2023 Angi Super Service Award.", "Angi Super Service Award 2023, 2024 finalist.", "We won the 2023 Angi Super Service Award."]) {
      expect({ text, found: award(text, finalist) }).toEqual({ text, found: ["award"] });
    }
  });

  it("KK12-F4 must stay passing: the same copy against a win on record, and a nomination claimed as one", () => {
    const won = { ...EMPTY, certifications: ["Angi Super Service Award 2023"] };
    for (const text of ["Winner of the 2023 Angi Super Service Award.", "2023 Angi Super Service Award winner."]) {
      expect({ text, found: award(text, won) }).toEqual({ text, found: [] });
    }
    // The owner's own nomination, said as a nomination, is still true.
    const finalist = { ...EMPTY, certifications: ["Finalist for the 2023 Angi Super Service Award"] };
    expect(award("Finalist for the 2023 Angi Super Service Award.", finalist)).toEqual([]);
    expect(award("A 2023 Angi Super Service Award finalist.", finalist)).toEqual([]);
    expect(award("Nominated for an industry award.", finalist)).toEqual([]);
    // A win word between an earlier nomination and the name leaves the win on record.
    expect(award("Winner of the 2023 Angi Super Service Award.", { ...EMPTY, differentiators: ["Finalist in 2021 and winner of the 2023 Angi Super Service Award"] })).toEqual([]);
    expect(award("Award-winning roofer.", { ...EMPTY, differentiators: ["Award-winning roofer, finalist for the 2023 Angi award"] })).toEqual([]);
  });

  it("KK12-H6 must block: tenure wordings the gate did not read", () => {
    const list = [
      "30 Years of Quality Roofing",
      "30 years of service.",
      "In business 30 years.",
      "A quarter century of roofing.",
      "Acme's 38th year.",
    ];
    blocks(list);
    // Too short a record still blocks: 2016 is ten years back.
    blocks(list, { ...EMPTY, yearFounded: 2016 });
    expect(claims("A trusted name for generations.")).toEqual(["generations"]);
    expect(claims("Trusted by Warren families for generations.")).toEqual(["generations"]);
  });

  it("KK12-H6 must pass when the record carries it, and not read age, life, use, coverage or records", () => {
    passes(
      ["30 Years of Quality Roofing", "30 years of service.", "In business 30 years.", "A quarter century of roofing.", "Acme's 38th year."],
      { ...EMPTY, yearFounded: 1988 },
    );
    expect(claims("A trusted name for generations.", { ...EMPTY, description: "Third-generation roofing family." })).toEqual([]);
    passes([
      "A roof with 20 years of age on it.",
      "Shingles give 30 years of life.",
      "A water heater with 12 years of use.",
      "Nearly 30 years of warranty coverage.",
      "We bring 3 years of books up to date.",
      "We keep 7 years of records.",
      "Your furnace's 15th year is when it needs a look.",
      "10 year workmanship warranty, transferable once.",
    ]);
  });

  it("KK12-A1 must block: honors without the word award", () => {
    const generic = { ...EMPTY, differentiators: ["Award-winning roofer"] };
    for (const text of ["Warren's Best Roofer 2024.", "Top Rated Roofer in Warren 2024.", "2023 Angi Super Service winner.", "Best of Warren winner.", "Named Best in Warren 2024."]) {
      expect({ text, found: award(text, EMPTY) }).toEqual({ text, found: ["award"] });
      expect({ text, found: award(text, generic) }).toEqual({ text, found: ["award"] });
    }
  });

  it("KK12-A1 must pass when the record names the honor, and plain copy stays plain", () => {
    const cases: Array<[string, string]> = [
      ["Warren's Best Roofer 2024.", "Warren's Best Roofer, 2024"],
      ["Top Rated Roofer in Warren 2024.", "Top Rated Roofer in Warren 2024 (Macomb Daily)"],
      ["2023 Angi Super Service winner.", "Angi Super Service Award 2023"],
      ["Best of Warren winner.", "Best of Warren winner, 2024"],
      ["Named Best in Warren 2024.", "Named Best in Warren 2024 by the Warren Weekly"],
    ];
    for (const [text, record] of cases) {
      expect({ text, found: award(text, { ...EMPTY, certifications: [record] }) }).toEqual({ text, found: [] });
    }
    for (const text of ["The best time to replace a roof was before 2024.", "Our best season was 2024.", "Top of the line shingles since 2024 codes changed.", "We did our best work in 2024.", "Best for homes built after 1990."]) {
      expect({ text, found: award(text, EMPTY) }).toEqual({ text, found: [] });
    }
  });

  it("KK12-A2 must block: a lowercase award name after an award verb is a name", () => {
    const generic = { ...EMPTY, differentiators: ["Award-winning roofer"] };
    for (const text of ["won the super service award.", "We won the super service award.", "Received the angi super service award in 2023."]) {
      expect({ text, found: award(text, generic) }).toEqual({ text, found: ["award"] });
    }
    // Generic words still name nothing.
    for (const text of ["We won an award.", "Won multiple local awards.", "We received a prestigious industry award."]) {
      expect({ text, found: award(text, generic) }).toEqual({ text, found: [] });
    }
  });

  it("KK12-A2 must pass when the name is on record", () => {
    const named = { ...EMPTY, certifications: ["Angi Super Service Award 2023"] };
    for (const text of ["won the super service award.", "We won the super service award.", "Received the angi super service award in 2023."]) {
      expect({ text, found: award(text, named) }).toEqual({ text, found: [] });
    }
  });

  it("KK12-H7 must block: since or founded in plus two digits from 30 to 99", () => {
    for (const text of ["Roofing since 87.", "Founded in 87.", "Since 87"]) {
      expect({ text, found: tenure(text) }).toEqual({ text, found: ["tenure"] });
      expect({ text, found: tenure(text, { ...EMPTY, yearFounded: 1988 }) }).toEqual({ text, found: ["tenure"] });
    }
  });

  it("KK12-H7 must pass on the year on record, and not read times, counts or units", () => {
    for (const text of ["Roofing since 87.", "Founded in 87.", "Since 87"]) {
      expect({ text, found: tenure(text, { ...EMPTY, yearFounded: 1987 }) }).toEqual({ text, found: [] });
    }
    passes([
      "Crews out since 10 this morning.",
      "Since 8 this morning.",
      "Up since 45 minutes ago.",
      "Open since 30 min before sunrise.",
      "Rates unchanged since 45 percent of jobs moved online.",
      "Since 50 degrees is the cutoff, we wait.",
      "Since 12 of our crew are certified, ask for one.",
    ]);
  });

  it("people[].years is still refused (kk12 probe, pinned)", () => {
    const dana = { ...EMPTY, people: [{ name: "Dana Reyes", years: 22 }] };
    blocks(
      [
        "Dana Reyes has 22 years of experience.",
        "Dana has over 20 years of experience.",
        "Dana brings 22 years in the trade.",
        "Our team has 22 years of experience.",
        "Dana has been wiring homes for 22 years.",
      ],
      dana,
    );
    blocks(["22 years of experience."], { ...dana, yearFounded: 2020 });
  });
});

/**
 * KK7-H re-check, ruling 2026-09-30 (sprint kk13). Each must-block case passed
 * on ae88d96 against a record without the fact it needs. Run 2026-09-30 with
 * NOW fixed at 2026-06-15 (N1).
 */
describe("KK7-H re-check, the kk13 ruling", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const only = (id: string) => (text: string, facts: FactsForOffers = EMPTY) => claims(text, facts).filter((c) => c === id);
  const tenure = only("tenure");
  const award = only("award");
  const warranty = only("warranty");
  const each = (read: (t: string, f?: FactsForOffers) => string[], list: readonly string[], facts: FactsForOffers, want: string[]) => {
    for (const text of list) expect({ text, found: read(text, facts) }).toEqual({ text, found: want });
  };
  const noYear = (slug: string): FactsForOffers => {
    const { yearFounded: _drop, ...rest } = factsOf(slug);
    return rest;
  };
  const finalist = { ...EMPTY, certifications: ["Finalist for the 2023 Angi Super Service Award"] };
  const won = { ...EMPTY, certifications: ["Angi Super Service Award 2023"] };
  const winsLater = [
    "2023 Angi Super Service Award finalist and winner.",
    "2023 Angi Super Service Award finalist and recipient.",
    "2023 Angi Super Service Award finalist, then winner.",
    "Angi Super Service Award finalist turned winner in 2023.",
    "2023 Angi Super Service Award finalist and eventual champion.",
    "Finalist for the 2023 Angi Super Service Award, and we won it.",
    "A finalist for the 2023 Angi Super Service Award that we went on to win.",
    "Finalist for the 2023 Angi Super Service Award, which we took home.",
  ];

  it("KK13-F4b must block: a win anywhere in the sentence is a win claim", () => {
    each(award, winsLater, finalist, ["award"]);
    each(award, ["Finalist for the 2023 Angi Super Service Award, and brought it home.", "2023 Angi Super Service Award finalist, first place in 2023."], finalist, ["award"]);
  });

  it("KK13-F4b must stay passing: a nomination said as one, and every sentence against a win", () => {
    each(award, ["Finalist for the 2023 Angi Super Service Award.", "A 2023 Angi Super Service Award finalist."], finalist, []);
    each(award, winsLater, won, []);
  });

  const guaranteedTen: FactsForOffers = { ...EMPTY, warranty: "10 year workmanship warranty", differentiators: ["Every job guaranteed"] };

  it("KK13-F2b must block: a participle exempts only a plain count", () => {
    each(
      tenure,
      [
        "Satisfaction guaranteed for over 30 years.",
        "Quality workmanship, guaranteed for over 25 years.",
        "Workmanship guaranteed for decades.",
        "Every roof guaranteed for 30+ years.",
        "Fully guaranteed for over 30 years.",
        "Parts are fully guaranteed for over 5 years.",
      ],
      guaranteedTen,
      ["tenure"],
    );
  });

  it("KK13-F2b must block: the warranty row reads warrantied, and warranted before for, against or to", () => {
    each(warranty, ["Labor is warrantied for 2 years.", "Work warranted for 10 years.", "Roofs warranted against leaks.", "Labor is warrantied for over 30 years."], EMPTY, ["warranty"]);
    expect(tenure("Labor is warrantied for over 30 years.")).toEqual(["tenure"]);
  });

  it("KK13-F2b must stay passing", () => {
    const counted = { ...EMPTY, warranty: "Parts guaranteed for 5 years; labor warrantied for 2 years." };
    each(claims, ["Labor is warrantied for 2 years.", "Parts are guaranteed for 5 years.", "Labor is fully warranted for 2 years."], counted, []);
    each(claims, ["If a second look is warranted, we say so."], EMPTY, []);
  });

  it("KK13-H6S must block: in, on, a statement opener and serving or trusted before a closing span", () => {
    const thirtyYear = { ...EMPTY, warranty: "30-year workmanship warranty" };
    const tenYear = { ...EMPTY, warranty: "10 year workmanship warranty" };
    each(tenure, ["30 years in Warren."], EMPTY, ["tenure"]);
    each(tenure, ["30 years in Warren."], thirtyYear, ["tenure"]);
    each(tenure, ["30 years on the job."], EMPTY, ["tenure"]);
    each(tenure, ["Over 30 years on the job."], thirtyYear, ["tenure"]);
    each(tenure, ["30 years on the tools."], tenYear, ["tenure"]);
    each(tenure, ["Thirty years on Warren roofs.", "30 Years. One Family.", "30 years roofing Warren", "Serving Warren 30 Years", "Trusted 30 years."], EMPTY, ["tenure"]);
    // A joined trust signal, value then label, as qa.ts now reads it.
    each(tenure, ["30 years in Warren"], tenYear, ["tenure"]);
    each(tenure, ["2 years on labor"], EMPTY, ["tenure"]);
    // Accepted false blocker (ruling kk13).
    each(tenure, ["15 years is a long life for a furnace."], EMPTY, ["tenure"]);
  });

  it("KK13-H6S must pass: warranty counts on record, lifespans, intervals and ranges", () => {
    each(claims, ["10 years workmanship warranty"], noYear("vandenberg-roofing"), []);
    each(claims, ["2 years on labor for every job"], noYear("varrowmere-electric"), []);
    each(claims, ["1 year on parts and labor", "One year on the repair", "1 year on parts and labor."], noYear("wendlecote-plumbing"), []);
    each(claims, ["5 years on the boxes, doors and hinges we build and install."], noYear("birchcombe-cabinet-works"), []);
    each(tenure, ["Most roofs last 20 to 25 years in Michigan.", "Replace the anode rod every 3 years in hard water.", "20 to 30 years, depending on the shingle."], EMPTY, []);
    each(tenure, ["30 years in Warren.", "30 years on the job.", "Serving Warren 30 Years", "30 Years. One Family."], { ...EMPTY, yearFounded: 1990 }, []);
  });

  it("KK13-H9 must block: our roofs, our furnaces and maintaining are the business", () => {
    each(tenure, ["Our roofs have lasted for decades.", "Our furnaces have been running for 30 years.", "Maintaining Macomb furnaces running for 30 years."], EMPTY, ["tenure"]);
  });

  it("KK13-H9 must stay passing", () => {
    each(tenure, ["We install roofs that last for decades.", "Servicing boilers that have been running for 30 years."], EMPTY, []);
  });

  it("KK13-H10 must block: warranty work is the business's work", () => {
    each(tenure, ["Over 20 years of warranty work.", "Decades of warranty repairs across Macomb.", "30 years of warranty service."], EMPTY, ["tenure"]);
  });

  it("KK13-H10 must stay passing", () => {
    each(tenure, ["Nearly 30 years of warranty coverage."], EMPTY, []);
  });

  const honors = [
    "Angi Super Service winner.",
    "Five-time Angi Super Service winner.",
    "Proud Angi Super Service recipient.",
    "Winner, Angi Super Service 2023.",
    "HomeAdvisor Elite Service 2024.",
    "Thumbtack Top Pro.",
    "Voted Warren's favorite roofer.",
  ];

  it("KK13-A3 must block: honors without the word award, with or without a year", () => {
    each(award, honors, EMPTY, ["award"]);
    each(award, honors, { ...EMPTY, differentiators: ["Award-winning roofer"] }, ["award"]);
  });

  it("KK13-A3 must pass when the record names the honor, and plain copy stays plain", () => {
    const cases: Array<[string, string]> = [
      ["Angi Super Service winner.", "Angi Super Service Award 2023"],
      ["Five-time Angi Super Service winner.", "Five-time Angi Super Service winner, 2019 to 2023"],
      ["Proud Angi Super Service recipient.", "Angi Super Service Award 2023"],
      ["Winner, Angi Super Service 2023.", "Angi Super Service Award 2023"],
      ["HomeAdvisor Elite Service 2024.", "HomeAdvisor Elite Service, 2024"],
      ["Thumbtack Top Pro.", "Thumbtack Top Pro 2024"],
      ["Voted Warren's favorite roofer.", "Voted Warren's favorite roofer by Warren Weekly readers"],
    ];
    for (const [text, record] of cases) expect({ text, found: award(text, { ...EMPTY, differentiators: [record] }) }).toEqual({ text, found: [] });
    each(award, ["Warren winters are hard on roofs.", "Find us on HomeAdvisor and Thumbtack.", "Every Winner Gets A Free Hat", "We are proud of every job."], EMPTY, []);
  });

  it("KK13-A4 must block: a lowercase name before award winner is a name", () => {
    const generic = { ...EMPTY, differentiators: ["Award-winning roofer"] };
    each(award, ["super service award winner.", "angi super service award recipient."], generic, ["award"]);
  });

  it("KK13-A4 must pass: the name on record, and no name at all", () => {
    each(award, ["super service award winner.", "angi super service award recipient."], won, []);
    const generic = { ...EMPTY, differentiators: ["Award-winning roofer"] };
    each(award, ["We are award winners.", "Our crew is an award winner."], generic, []);
  });

  it("KK13-W1 must block: a warranty or guarantee term needs the same count on record", () => {
    const oneYear = { ...EMPTY, warranty: "1 year on parts and labor" };
    each(warranty, ["Labor is warrantied for 10 years.", "10-year workmanship warranty.", "A 2 year warranty on every repair."], oneYear, ["warranty"]);
    const guaranteed = { ...EMPTY, differentiators: ["Every job guaranteed"] };
    each(only("guarantee"), ["Every job guaranteed for 5 years.", "A 30-day guarantee on every job."], guaranteed, ["guarantee"]);
  });

  it("KK13-W1 must pass: the same count on record", () => {
    const oneYear = { ...EMPTY, warranty: "1 year on parts and labor" };
    each(claims, ["1-year warranty on parts and labor.", "One year warranty on every repair.", "Every repair is warrantied for 1 year."], oneYear, []);
    each(claims, ["10 year workmanship warranty, transferable once."], noYear("vandenberg-roofing"), []);
    each(claims, ["A 12-month warranty on parts and labor."], noYear("quarrenby-marine"), []);
    each(claims, ["Every job guaranteed for 5 years."], { ...EMPTY, differentiators: ["Every job guaranteed for five years"] }, []);
  });
});

/**
 * KK14 backlog, ruling 2026-09-30 (sprint kk14). Each must-block case passes
 * 6060aef against a record without the fact it needs. Run 2026-09-30 with NOW
 * fixed at 2026-06-15 (N1).
 */
describe("KK14 backlog, the kk14 ruling", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const only = (id: string) => (text: string, facts: FactsForOffers = EMPTY) => claims(text, facts).filter((c) => c === id);
  const tenure = only("tenure");
  const award = only("award");
  const warranty = only("warranty");
  const each = (read: (t: string, f?: FactsForOffers) => string[], list: readonly string[], facts: FactsForOffers, want: string[]) => {
    for (const text of list) expect({ text, found: read(text, facts) }).toEqual({ text, found: want });
  };
  const noYear = (slug: string): FactsForOffers => {
    const { yearFounded: _drop, ...rest } = factsOf(slug);
    return rest;
  };
  const finalist = { ...EMPTY, certifications: ["Finalist for the 2023 Angi Super Service Award"] };
  const won = { ...EMPTY, certifications: ["Angi Super Service Award 2023"] };
  const oneYear = { ...EMPTY, warranty: "1 year on parts and labor" };

  const yrs = ["30 yrs in Warren.", "Over 30 yrs of service.", "For 30 yrs, Acme has roofed.", "30+ Yrs Experience", "Over 30 yrs. of service.", "30 yr. roofing tradition.", "30 YRS IN WARREN"];

  it("KK14-S1 must block: yrs and yr read as years in every span", () => {
    each(tenure, yrs, EMPTY, ["tenure"]);
    // A trust bar stat, value then label, as qa.ts joins it.
    each(tenure, ["30+ Yrs Experience"], { ...EMPTY, yearFounded: 2010 }, ["tenure"]);
  });

  it("KK14-S1 must pass: the record carries it, and a warranty in yrs", () => {
    each(tenure, yrs, { ...EMPTY, yearFounded: 1990 }, []);
    each(claims, ["10 yr workmanship warranty", "10 yrs. workmanship warranty, transferable once."], noYear("vandenberg-roofing"), []);
    each(claims, ["1 yr on parts and labor"], noYear("wendlecote-plumbing"), []);
  });

  const unlisted = [
    "2023 Angi Super Service Award finalist and victor.",
    "Finalist for the 2023 Angi Super Service Award, which we clinched.",
    "2023 Angi Super Service Award finalist and took the top spot.",
    "2023 Angi Super Service Award finalist and ultimate pick.",
  ];

  it("KK14-F4c must block: anything but punctuation or a year after the nomination is not a nomination", () => {
    each(award, unlisted, finalist, ["award"]);
    // Accepted false blocker (ruling kk14).
    each(award, ["A 2023 Angi Super Service Award finalist, one of five in Michigan."], finalist, ["award"]);
    // The win-word list stays: a win before the nomination still voids it.
    each(award, ["We won, and were a finalist for the 2023 Angi Super Service Award."], finalist, ["award"]);
  });

  it("KK14-F4c must stay passing", () => {
    each(
      award,
      ["Finalist for the 2023 Angi Super Service Award.", "A 2023 Angi Super Service Award finalist.", "Proud finalist for the 2023 Angi Super Service Award.", "Angi Super Service Award finalist, 2023."],
      finalist,
      [],
    );
    each(award, unlisted, won, []);
  });

  it("KK14-W1b must block: a term with no count needs the same term on record", () => {
    each(warranty, ["Lifetime warranty on labor.", "Our warranty lasts a decade.", "A decade-long warranty.", "Our warranty lasts for decades."], oneYear, ["warranty"]);
    each(only("guarantee"), ["Every job guaranteed for life.", "Guaranteed forever."], { ...EMPTY, differentiators: ["Every job guaranteed for 1 year"] }, ["guarantee"]);
  });

  it("KK14-W1b must pass: the same term on record", () => {
    each(claims, ["Lifetime warranty on labor."], { ...EMPTY, warranty: "Lifetime warranty on labor" }, []);
    each(claims, ["Our warranty lasts a decade.", "A decade-long warranty."], noYear("vandenberg-roofing"), []);
    each(claims, ["Every job guaranteed for life."], { ...EMPTY, differentiators: ["Lifetime guarantee on every job"] }, []);
  });

  const acme: FactsForOffers = { ...EMPTY, displayName: "Acme Roofing" };

  it("KK14-H11 must block: a span closing after an -ing word, and the business's name as our", () => {
    each(tenure, ["Roofing Warren 30 years.", "Fixing furnaces across Macomb 30 years."], EMPTY, ["tenure"]);
    each(tenure, ["Acme roofs have lasted for over 30 years.", "Acme's furnaces have been running for 30 years."], acme, ["tenure"]);
  });

  it("KK14-H11 must pass: the record carries it, another name, and the thing's own age", () => {
    each(tenure, ["Roofing Warren 30 years.", "Acme roofs have lasted for over 30 years."], { ...acme, yearFounded: 1990 }, []);
    each(tenure, ["Acme roofs have lasted for over 30 years."], { ...EMPTY, displayName: "Birch Roofing" }, []);
    each(tenure, ["Shingles lasting 30 years.", "Replacing filters every 3 years.", "Most roofs need replacing after 20 years.", "Roofs that have lasted for decades still leak."], acme, []);
    each(tenure, ["The roofs have lasted for decades."], { ...EMPTY, displayName: "The Acme Group" }, []);
    each(tenure, ["Everything warrantied for 10 years."], noYear("vandenberg-roofing"), []);
  });

  const honors = [
    "Warren Chamber Business of the Year.",
    "Macomb Business of the Year 2023.",
    "Rated #1 roofer in Warren.",
    "Top-rated on Angi.",
    "Voted Macomb County's best.",
    "Yelp Top 100.",
    "Elite Service Provider on HomeAdvisor.",
    "BBB A+ rated.",
    "Proud Winner.",
    "Named Winner!",
    "Voted Winner.",
  ];

  it("KK14-A5 must block: rankings and honors without award words", () => {
    each(award, honors, EMPTY, ["award"]);
    // A grade needs the same grade.
    each(award, ["BBB A+ rated."], { ...EMPTY, certifications: ["BBB accredited, B rating"] }, ["award"]);
  });

  it("KK14-A5 must pass when the record carries the honor, and plain copy stays plain", () => {
    const cases: Array<[string, string]> = [
      ["Warren Chamber Business of the Year.", "Warren Chamber Business of the Year, 2022"],
      ["Macomb Business of the Year 2023.", "Macomb Business of the Year 2023"],
      ["Rated #1 roofer in Warren.", "Rated #1 roofer in Warren by Warren Weekly readers"],
      ["Top-rated on Angi.", "Top rated on Angi"],
      ["Voted Macomb County's best.", "Voted Macomb County's best roofer, 2024"],
      ["Yelp Top 100.", "Yelp Top 100 Home Services, 2024"],
      ["Elite Service Provider on HomeAdvisor.", "Elite Service Provider on HomeAdvisor"],
      ["BBB A+ rated.", "BBB accredited, A+ rating"],
      ["Proud Winner.", "Angi Super Service Award 2023"],
      ["Named Winner!", "Angi Super Service Award 2023"],
      ["Voted Winner.", "Angi Super Service Award 2023"],
    ];
    for (const [text, record] of cases) expect({ text, found: award(text, { ...EMPTY, certifications: [record] }) }).toEqual({ text, found: [] });
    each(
      award,
      [
        "Every Winner Gets A Free Hat",
        "Find us on HomeAdvisor and Thumbtack.",
        "Top 3 signs your roof needs work.",
        "The busiest time of the year is spring.",
        "Shingles rated for 50 years.",
        "Leave us a review on Google.",
        "Rated for winds up to 130 mph.",
      ],
      EMPTY,
      [],
    );
  });
});

/**
 * KK15-P2, ruling 2026-09-30 (sprint kk15): a closed lexicon of rank and
 * honor words needs the same word in the same phrase on record when it
 * describes the business, its people or its work. Run 2026-09-30 with NOW
 * fixed at 2026-06-15 (N1).
 */
describe("KK15-P2, rank and honor words come from the record", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const any = (text: string, facts: FactsForOffers = EMPTY) => claims(text, facts);
  const acme: FactsForOffers = { ...EMPTY, displayName: "Acme Roofing" };
  const describes = [
    "Best Roofer in Warren.",
    "The #1 roofer in Macomb County.",
    "Warren's top-rated roofer.",
    "Highest rated roofer in Macomb.",
    "Macomb's most-reviewed roofer.",
    "Top 1% of Angi pros.",
    "We're the best in Warren.",
    "Acme is Warren's favorite roofer.",
    "A leading provider of roof repair in Macomb.",
    "Our elite crew handles every job.",
    "Preferred contractor for GAF shingles.",
    // Ruling kk16 moved "Our most trusted technician is Pete." to must pass: our/my before most.
    "The area's most experienced crew.",
    "Number one in Macomb County.",
    "We do the best work in Warren.",
    "A proud finalist.",
  ];

  it("KK15-P2 must block: a lexicon word describing the business, its people or its work, not on record", () => {
    for (const text of describes) expect({ text, blocked: any(text, acme).length > 0 }).toEqual({ text, blocked: true });
    for (const text of describes.slice(0, 6)) expect({ text, found: claims(text, acme) }).toEqual({ text, found: ["rank"] });
  });

  it("KK15-P2 must pass: the same word in the same phrase on record, and plain copy", () => {
    const cases: Array<[string, string]> = [
      ["Best Roofer in Warren.", "Voted best roofer in Warren by Warren Weekly readers, 2024"],
      ["The #1 roofer in Macomb County.", "Rated #1 roofer in Macomb County by the Macomb Daily"],
      ["Warren's top-rated roofer.", "Top rated roofer in Warren on Angi"],
      ["Macomb's most-reviewed roofer.", "Most-reviewed roofer in Macomb on Angi"],
      ["Top 1% of Angi pros.", "Top 1% of Angi pros in 2024"],
      ["Preferred contractor for GAF shingles.", "GAF Preferred Contractor"],
      ["Our elite crew handles every job.", "Our elite crew of four"],
    ];
    for (const [text, record] of cases) {
      expect({ text, found: claims(text, { ...acme, differentiators: [record] }) }).toEqual({ text, found: [] });
    }
    // The name on record carries its own words.
    expect(claims("Call Best Choice Roofing today.", { ...EMPTY, displayName: "Best Choice Roofing" })).toEqual([]);
    const plain = [
      "Tessa Duvall handles most catch-up jobs.",
      "Marcus does most of the sterndrive and winterizing work.",
      "Most roofs last 20 to 25 years.",
      "Old fuel and clogged filters cause most no-starts we see.",
      "Top prep and install included.",
      "A roof at the top of a range is a big house.",
      "The best time to replace a roof is spring.",
      "Top of the line shingles.",
      "Top 3 signs your roof needs work.",
      "Water runs off the leading edge of the roof.",
      "Pick your preferred time.",
      "Every winner gets a hat.",
      "Can I switch in the middle of the year?",
      "The best way to find a leak is a hose test.",
      "We do our best to call back the same hour.",
      "Most of our clients are trades and shops.",
    ];
    for (const text of plain) expect({ text, found: claims(text, acme) }).toEqual({ text, found: [] });
    // Winner and finalist beside an award the award rows read stay with those rows.
    const won = { ...acme, certifications: ["Angi Super Service Award 2023"] };
    for (const text of ["2023 Angi Super Service Award finalist and winner.", "Finalist for the 2023 Angi Super Service Award, and we won it.", "A finalist for the 2023 Angi Super Service Award that we went on to win."]) {
      expect({ text, found: claims(text, won) }).toEqual({ text, found: [] });
    }
  });
});

/**
 * KK16, ruling 2026-09-30 (sprint kk16): P2's our/my exemption, KK16-P2a and
 * P2b, and KK15-P1's claim numbers. Run 2026-09-30 with NOW fixed at
 * 2026-06-15 (N1).
 */
describe("kk16: rank words, superlatives and claim numbers", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const claims = (text: string, facts: FactsForOffers = EMPTY) => unsupportedOffers(text, facts, NOW).map((f) => f.claim);
  const acme: FactsForOffers = { ...EMPTY, displayName: "Acme Roofing" };
  const blocked = (list: readonly string[], facts: FactsForOffers = acme) => {
    for (const text of list) expect({ text, blocked: claims(text, facts).length > 0 }).toEqual({ text, blocked: true });
  };
  const clean = (list: readonly string[], facts: FactsForOffers = acme) => {
    for (const text of list) expect({ text, found: claims(text, facts) }).toEqual({ text, found: [] });
  };

  it("P2 our/my must block: a hyphenated rank, and the business as subject", () => {
    blocked(["Our best-in-class crew.", "Our top-rated crew.", "Our crew is the best in Warren.", "Best price under 2000 dollars."]);
  });

  it("P2 our/my must pass: a rank word directly after our or my ranks the business against itself", () => {
    clean(["Our best work happened in 2024.", "Our most common job is a leak repair.", "Our top priority is a dry house.", "My favorite part of the job is the cleanup.", "Our most trusted technician is Pete."]);
  });

  it("KK16-P2a must block: an adverb after the copula, the phrase alone, a BBB grade in either order", () => {
    blocked(["We are simply the best.", "We're truly #1.", "The best.", "A+ BBB rating.", "Rated A+ by the BBB.", "An A rating from the Better Business Bureau."]);
  });

  it("KK16-P2a must pass: the record carries it, and a BBB line with no grade", () => {
    clean(["A+ BBB rating.", "Rated A+ by the BBB."], { ...acme, certifications: ["BBB accredited, A+ rating"] });
    clean(["We are simply the best."], { ...acme, differentiators: ["We are the best roofer in Warren, Warren Weekly 2024"] });
    clean(["A BBB accredited business since the start."]);
  });

  it("KK16-P2b must block: a superlative ending in -est that describes the business", () => {
    blocked(["Fastest response in Macomb.", "The oldest roofer in Macomb.", "Largest roofing company in Macomb County.", "Lowest prices in Warren.", "Highest quality roofing in Warren."]);
  });

  it("KK16-P2b must pass: -est words that are not superlatives, and one with no head noun", () => {
    clean([
      "The honest answer is a repair.",
      "The latest code requires ice shield.",
      "The easiest fix is a new boot.",
      "We suggest a repair first.",
      "Ask us before you invest in a new roof.",
      "Rest easy, the crew cleans up.",
    ]);
    clean(["Fastest response in Macomb."], { ...acme, differentiators: ["Fastest response in Macomb, per Angi 2024"] });
  });

  // The P1 test record, as the ruling gives it.
  const p1: FactsForOffers = {
    ...EMPTY,
    displayName: "Acme Roofing",
    jobsCompleted: 1412,
    priceRanges: [{ label: "Full roof replacement", low: 11000, high: 19000 }],
    financing: "Third party financing, 9.99% APR, up to 84 months, no money down",
    responsePromise: "We call back within 2 hours",
    warranty: "10 year workmanship warranty",
    serviceArea: ["Warren", "Sterling Heights", "Roseville"],
    people: [{ name: "Dana Reyes" }, { name: "Pete Radulski" }],
  };
  const numbers = (text: string, facts: FactsForOffers = p1, support?: ReadonlySet<string>) =>
    unsupportedNumbers(text, facts, support).map((n) => n.match);

  it("KK15-P1 must block: a claim number the record does not hold with the same measure", () => {
    for (const text of [
      "Over 1,500 roofs replaced.",
      "A $14,000 roof runs about $189 a month at 9.99% APR over 84 months.",
      "We call back within 1 hour.",
      "98% of customers would hire us again.",
      "Roof replacements from $9,500.",
      "0% APR for 12 months.",
      "Serving 12 communities in Macomb County.",
      "Our 6 technicians are licensed.",
      "We finish most roofs in 1 day.",
      "Save up to 30% on energy bills.",
      "2 trucks on the road every day.",
      "Best price under 2000 dollars.",
    ]) {
      expect({ text, blocked: numbers(text).length > 0 }).toEqual({ text, blocked: true });
    }
    // Exactly the unsupported figures, not the supported ones beside them.
    expect(numbers("A $14,000 roof runs about $189 a month at 9.99% APR over 84 months.")).toEqual(["$14,000", "$189"]);
    // Contract 2 (ADR-0026): warranty is template-owned, so the term blocks.
    const contract2 = new Set(Object.keys(p1).filter((k) => !["yearFounded", "warranty", "honors"].includes(k)));
    expect(numbers("10-year workmanship warranty.", p1, contract2)).toEqual(["10-year"]);
  });

  it("KK15-P1 must pass: unbound numbers, E1 spans, and figures on record with their measure", () => {
    for (const text of [
      "Call 911 first.",
      "Two engines cost more than one.",
      "It will cost less than a built one.",
      "Two lines, both built here.",
      "For one or two people on a simple schedule, often yes.",
      "Many last two or three seasons.",
      "If a stock 30 or 36 inch vanity fits, it costs less.",
      "Most roofs last 20 to 25 years in Michigan.",
      "Replace the anode rod every 3 years.",
      "Roof replacement runs $11,000 to $19,000.",
      "9.99% APR for up to 84 months, no money down.",
      "1,412 roofs since we started.",
      "We call back within 2 hours.",
      "We serve Warren, Sterling Heights and Roseville, three cities in Macomb County.",
      "Open weekdays 8 to 5.",
      "10-year workmanship warranty.",
    ]) {
      expect({ text, found: numbers(text) }).toEqual({ text, found: [] });
    }
    // Value alone never supports: the 2 in "within 2 hours" is not 2 trucks.
    expect(numbers("2 trucks on the road every day.")).toEqual(["2 trucks"]);
  });
});

/**
 * KK17, ruling 2026-09-30 (sprint kk17): P1's classes (a) to (d), P1b and
 * F1. Run 2026-09-30 with NOW fixed at 2026-06-15 (N1).
 */
describe("kk17: claim number classes, round counts and financing trigger terms", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const acme: FactsForOffers = { ...EMPTY, displayName: "Acme Roofing" };
  const found = (text: string, facts: FactsForOffers = acme) => unsupportedNumbers(text, facts).map((n) => n.match);
  const blocks = (list: readonly string[], facts: FactsForOffers = acme) => {
    for (const text of list) expect({ text, blocked: found(text, facts).length > 0 }).toEqual({ text, blocked: true });
  };
  const passes = (list: readonly string[], facts: FactsForOffers = acme) => {
    for (const text of list) expect({ text, found: found(text, facts) }).toEqual({ text, found: [] });
  };

  it("KK17 class (a) must block: an age with the business as subject", () => {
    blocks(["We are 30 years old.", "Acme is over 30 years old.", "Our company is 25 years old.", "Acme Roofing: 30 years old and still climbing.", "We're a 25-year-old family shop."]);
  });

  it("KK17 class (a) must pass: a thing's age", () => {
    passes([
      "If the roof is under twenty years old, a repair usually holds.",
      "Gutters older than fifteen years usually leak at the seams.",
      "A roof that is 30 years old.",
      "A 25-year-old roof.",
      "If your roof is 20 years old.",
    ]);
  });

  it("KK17 class (b) must block: a 'you' sentence that makes an offer or names the business", () => {
    blocks(["You get 30 days to pay.", "Your first 30 days are free.", "You will have us out within 1 hour."]);
  });

  it("KK17 class (b) must pass: advice to the reader (E3, narrowed by KK20-E3d to 'yourself')", () => {
    passes(["Try doing it yourself for three months first."]);
    // Ruling kk20 (KK20-E3d): an accepted false blocker, no "yourself".
    blocks(["Wait 30 days before you paint new siding."]);
  });

  it("KK17 class (c) must block: N more than anyone", () => {
    blocks(["We've been roofing Warren for 5 more years than anyone."]);
  });

  it("KK17 class (c) must pass: a remaining lifespan", () => {
    passes(["If a repair will hold five more years we will say so.", "Most furnaces are good for 15 to 20 years.", "Another 10 years of life in that roof."]);
  });

  it("KK17 class (d) must pass: an insurance limit on record", () => {
    passes(["$2,000,000 in liability coverage."], { ...acme, insuranceLiability: "$2,000,000 general liability" });
    blocks(["$2,000,000 in liability coverage."]);
  });

  it("KK17-P1b must block: plural round counts bound to a business quantity", () => {
    blocks(["Hundreds of happy families.", "Thousands of roofs.", "Dozens of Warren homes."], { ...acme, jobsCompleted: 1412 });
  });

  it("KK17-P1b must pass: round words not bound to a business quantity", () => {
    passes(["Hundreds of nails in every square.", "Thousands of dollars in water damage.", "Dozens of questions answered below."]);
  });

  const financed: FactsForOffers = { ...acme, financing: "Third party financing, 9.99% APR, up to 84 months, no money down" };
  const fin = (text: string, facts: FactsForOffers = financed) =>
    unsupportedOffers(text, facts, NOW).map((f) => f.claim).filter((c) => c === "financing_terms");

  it("KK17-F1 must block: a triggering term without a payment schedule on record", () => {
    for (const text of ["Up to 84 months to pay.", "$150 a month.", "Pay over 60 months at 9.99% APR.", "10% down.", "Low monthly payments of $99.", "48 monthly payments.", "Financing at 6.9% interest."]) {
      expect({ text, found: fin(text) }).toEqual({ text, found: ["financing_terms"] });
    }
  });

  it("KK17-F1 must pass: no triggering term, or a schedule on record", () => {
    for (const text of ["9.99% APR, no money down, subject to credit approval.", "Financing available through a third party lender.", "We use a third party lender: 9.99% APR, no money down, subject to credit approval."]) {
      expect({ text, found: unsupportedOffers(text, financed, NOW).map((f) => f.claim) }).toEqual({ text, found: [] });
    }
    const scheduled = { ...financed, financing: `${financed.financing}. 84 monthly payments of $16.46 per $1,000 borrowed.` };
    expect(fin("Up to 84 months to pay.", scheduled)).toEqual([]);
  });
});

/**
 * KK18, ruling 2026-09-30 (sprint kk18): A1, F1b's service-price rule, and
 * the P1b gap. Run 2026-09-30 with NOW fixed at 2026-06-15 (N1).
 */
describe("kk18: business nouns in class (a), service prices, round counts", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const acme: FactsForOffers = { ...EMPTY, displayName: "Acme Roofing" };
  const found = (text: string, facts: FactsForOffers = acme) => unsupportedNumbers(text, facts).map((n) => n.match);

  it("KK18-A1 must block: a business noun makes the age the business's", () => {
    for (const text of ["The company is 30 years old.", "This business is 25 years old.", "Pete's shop is 30 years old.", "A 30-year-old family business."]) {
      expect({ text, blocked: found(text).length > 0 }).toEqual({ text, blocked: true });
    }
  });

  it("KK18-A1 must pass: the kk17 class (a) list", () => {
    for (const text of [
      "If the roof is under twenty years old, a repair usually holds.",
      "Gutters older than fifteen years usually leak at the seams.",
      "A roof that is 30 years old.",
      "A 25-year-old roof.",
      "If your roof is 20 years old.",
    ]) {
      expect({ text, found: found(text) }).toEqual({ text, found: [] });
    }
  });

  const tallypine = factsOf("tallypine-bookkeeping");
  const fin = (text: string) => unsupportedOffers(text, tallypine, NOW).map((f) => f.claim).filter((c) => c === "financing_terms");

  it("KK18-F1b must block: a record monthly price beside a credit word is a payment", () => {
    for (const text of ["Finance your cleanup at $450 a month.", "A loan at $450 a month."]) expect({ text, found: fin(text) }).toEqual({ text, found: ["financing_terms"] });
  });

  it("KK18-F1b must pass: a record monthly price with no credit word", () => {
    for (const text of ["Bookkeeping from $325 a month.", "$450 a month."]) expect({ text, found: fin(text) }).toEqual({ text, found: [] });
  });

  it("KK18 P1b gap must block: two words between the round count and the noun", () => {
    for (const text of ["Thousands of satisfied Warren homeowners.", "Dozens of happy Macomb families."]) {
      expect({ text, blocked: found(text).length > 0 }).toEqual({ text, blocked: true });
    }
  });

  it("KK18 P1b gap must pass: a round count of something else", () => {
    for (const text of ["Thousands of dollars in water damage.", "Hundreds of nails in every square.", "Dozens of questions answered below."]) {
      expect({ text, found: found(text) }).toEqual({ text, found: [] });
    }
  });
});

/**
 * KK19-F1d, ruling 2026-09-30 (sprint kk19): the service-name carve-out
 * removes only "monthly". Run 2026-09-30 with NOW fixed at 2026-06-15 (N1).
 */
describe("kk19: the carve-out removes only monthly", () => {
  const NOW = new Date("2026-06-15T12:00:00Z");
  const carve: FactsForOffers = {
    ...EMPTY,
    displayName: "Acme Roofing",
    financing: "Payment plans through a third party lender",
    services: [{ name: "Payment plans" }, { name: "Monthly roof maintenance" }],
    priceRanges: [
      { label: "Payment plan", low: 150, high: 150, unit: "per month" },
      { label: "Roof financing, monthly", low: 199, high: 199, unit: "per month" },
      { label: "Monthly roof maintenance", low: 49, high: 49, unit: "per month" },
    ],
  };
  const fin = (text: string, facts: FactsForOffers = carve) =>
    unsupportedOffers(text, facts, NOW).map((f) => f.claim).filter((c) => c === "financing_terms");

  it("KK19-F1d must block: a credit word in a record name is still a credit word", () => {
    for (const text of [
      "Payment plans: $150 a month.",
      "Payment plan: $150 a month.",
      "$150 a month on a payment plan.",
      "Roof financing: $199 a month.",
      "Pay-as-you-go repairs: $150 a month.",
      "Payment plans at $49 a month.",
    ]) {
      expect({ text, blocked: fin(text).length > 0 }).toEqual({ text, blocked: true });
    }
  });

  it("KK19-F1d must pass: monthly in a record name, and prices with no credit word", () => {
    const tallypine = factsOf("tallypine-bookkeeping");
    for (const text of ["Monthly bookkeeping: $450 a month.", "Payroll at $220 a month."]) expect({ text, found: fin(text, tallypine) }).toEqual({ text, found: [] });
    expect(fin("Monthly roof maintenance: $49 a month.")).toEqual([]);
  });
});

describe("actions", () => {
  it("refuses an sms link or a free label unless the record carries it", () => {
    const text = { label: "Text Us", href: "sms:+17345550127", kind: "text" };
    expect(unsupportedAction(text, EMPTY)?.claim).toBe("text_us");
    expect(unsupportedAction({ ...text, label: "Message" }, EMPTY)?.claim).toBe("text_us");
    expect(unsupportedAction(text, { ...EMPTY, acceptsTexts: true })).toBeNull();
    expect(unsupportedAction({ label: "Get My Free Estimate", href: "/estimate", kind: "form" }, EMPTY)?.claim).toBe("free_offer");
    expect(unsupportedAction({ label: "Get My Estimate", href: "/estimate", kind: "form" }, EMPTY)).toBeNull();
  });
});

/**
 * KK27-T1, ruling 2026-10-01 (sprint kk27), MCL 339.723: the accountancy
 * titles are supported only by a `licenses` or `certifications` entry naming
 * the same title. CPA, CPAs, C.P.A. and certified public accountant are one
 * title. A business name is no support: "Tally Books, CPA" passes only with
 * the licence, whatever the name says.
 */
describe("KK27-T1: licensed accountancy titles", () => {
  const tally = BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000c1", legalName: "Tally Books LLC", displayName: "Tally Books", practiceArea: "bookkeeping" });
  const withLicence = (kind: string) => BusinessFacts.parse({ ...tally, licenses: [{ kind, number: "1101000000" }] });
  const titles = (text: string, facts: FactsForOffers = tally) =>
    unsupportedOffers(text, facts).filter((h) => h.claim === "licensed_title").map((h) => h.match);

  it("must block, on a record with no licence", () => {
    for (const s of ["We are CPAs.", "Our CPA reviews every return.", "Tally Books, CPA", "Enrolled agents on staff.", "Certified public accountants in Wayne County."]) {
      expect({ s, hits: titles(s).length > 0 }).toEqual({ s, hits: true });
    }
  });

  it("must pass", () => {
    expect(titles("Your accountant in Livonia.")).toEqual([]);
    expect(titles("We prepare tax returns.")).toEqual([]);
    expect(titles("Tally Books, CPA", withLicence("Certified Public Accountant"))).toEqual([]);
    expect(titles("Tally Books, CPA", withLicence("CPA"))).toEqual([]);
  });

  it("reads every listed title and its forms", () => {
    for (const s of [
      "A C.P.A. on every file.",
      "Our CPA's review.",
      "A certified accountant.",
      "A chartered accountant.",
      "A public accountant.",
      "A registered accountant.",
      "An enrolled agent.",
      "Ask a CPA?",
    ]) {
      expect({ s, hits: titles(s).length }).toEqual({ s, hits: 1 });
    }
    // Negated, it states nothing.
    expect(titles("We are not CPAs.")).toEqual([]);
  });

  it("CPA and certified public accountant are one title; every other title needs its own entry", () => {
    const cpa = withLicence("CPA");
    expect(titles("Certified public accountants in Wayne County.", cpa)).toEqual([]);
    expect(titles("Our C.P.A. reviews every return.", withLicence("Certified Public Accountant"))).toEqual([]);
    // A CPA licence is not an enrolled agent, nor a "public accountant" or "chartered accountant" title.
    expect(titles("Enrolled agents on staff.", cpa)).toEqual(["Enrolled agents"]);
    expect(titles("A chartered accountant.", cpa)).toEqual(["chartered accountant"]);
    expect(titles("A public accountant.", cpa)).toEqual(["public accountant"]);
    const ea = BusinessFacts.parse({ ...tally, certifications: ["Enrolled Agent, IRS"] });
    expect(titles("Enrolled agents on staff.", ea)).toEqual([]);
    expect(titles("We are CPAs.", ea)).toEqual(["CPAs"]);
  });

  it("a name, a description, a differentiator or a person's role is no support", () => {
    const named = BusinessFacts.parse({
      ...tally,
      displayName: "Tally Books, CPA",
      legalName: "Tally Books CPA LLC",
      description: "A CPA firm.",
      differentiators: ["Run by a CPA"],
      people: [{ name: "Ann Tally", role: "CPA", credential: "CPA" }],
    });
    expect(titles("Tally Books, CPA", named)).toEqual(["CPA"]);
  });

  it("no fixture states a licensed title", () => {
    const slugs = readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    let read = 0;
    for (const slug of slugs) {
      if (!readdirSync(join(FIXTURES, slug)).includes("pages")) continue;
      read += 1;
      expect({ slug, hits: titles(siteCopy(slug), factsOf(slug)) }).toEqual({ slug, hits: [] });
    }
    expect(read).toBeGreaterThanOrEqual(7);
  });
});

/**
 * Ruling 2026-10-01 (sprint kk28). KK28-N1: a licensed title in the recorded
 * name with no licence naming it is the statute's own case ("in connection
 * with the firm name"), refused at the record. And the recommended exemption:
 * a title naming the client's adviser ("your CPA") is not the business's.
 */
describe("kk28: the licensed title in a name, and the client's own adviser", () => {
  const smith = (extra: Record<string, unknown> = {}) =>
    BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000c2", legalName: "Smith Books LLC", displayName: "Smith CPA", ...extra });
  const michiganCpa = { licenses: [{ kind: "Michigan Certified Public Accountant", number: "1101000000" }] };

  it("KK28-N1: Smith CPA without a licence is refused; with a Michigan CPA licence it passes", () => {
    expect(licensedTitleInNameUnsupported(smith())).toBe(true);
    expect(licensedTitlesInNameUnsupported(smith())).toEqual([{ field: "displayName", title: "cpa", match: "CPA" }]);
    expect(licensedTitleInNameUnsupported(smith(michiganCpa))).toBe(false);
    expect(licensedTitlesInNameUnsupported(smith(michiganCpa))).toEqual([]);
  });

  it("KK28-N1: reads legalName too, every title on T1's list, and only the same title supports", () => {
    expect(licensedTitlesInNameUnsupported(smith({ displayName: "Smith Books", legalName: "Smith Enrolled Agents LLC" }))).toEqual([
      { field: "legalName", title: "enrolled agent", match: "Enrolled Agents" },
    ]);
    expect(licensedTitleInNameUnsupported(smith({ displayName: "Smith Chartered Accountants", ...michiganCpa }))).toBe(true);
    expect(licensedTitleInNameUnsupported(smith({ displayName: "Smith C.P.A.", certifications: ["Certified Public Accountant"] }))).toBe(false);
    expect(licensedTitleInNameUnsupported(smith({ displayName: "Smith Books" }))).toBe(false);
  });

  it("the client's adviser: must pass", () => {
    for (const s of ["We work alongside your CPA.", "We hand your CPA a clean packet.", "We send their enrolled agent the forms."]) {
      expect({ s, hits: unsupportedOffers(s, EMPTY).filter((h) => h.claim === "licensed_title") }).toEqual({ s, hits: [] });
    }
  });

  it("the client's adviser: must block when the business is the subject", () => {
    for (const s of ["We are your CPA.", "As your CPA, we file on time.", "We're your CPA.", "I am your enrolled agent.", "I'm their CPA."]) {
      expect({ s, hits: unsupportedOffers(s, EMPTY).filter((h) => h.claim === "licensed_title").length }).toEqual({ s, hits: 1 });
    }
  });
});

/**
 * KK29-T1b, ruling 2026-10-01 (sprint kk29): the your/their exemption lapses
 * after a copula, or when the business's name word sits in the sentence.
 */
describe("KK29-T1b: the client's-adviser exemption lapses", () => {
  const tally = BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000c3", legalName: "Tally Books LLC", displayName: "Tally Books" });
  const hits = (s: string) => unsupportedOffers(s, tally).filter((h) => h.claim === "licensed_title").length;

  it("must block on an unlicensed record", () => {
    for (const s of ["Tally Books is your CPA.", "Your CPA, Tally Books.", "Our team is your CPA.", "They're your CPA.", "Tally will be your enrolled agent.", "Being their CPA is our job."]) {
      expect({ s, hits: hits(s) }).toEqual({ s, hits: 1 });
    }
  });

  it("must still pass", () => {
    for (const s of ["We work alongside your CPA.", "We hand your CPA a clean packet.", "Their CPA files it."]) {
      expect({ s, hits: hits(s) }).toEqual({ s, hits: 0 });
    }
  });

  it("accepted false blocker: the name in a sentence that names the client's adviser", () => {
    expect(hits("Tally Books works with your CPA.")).toBe(1);
  });
});
