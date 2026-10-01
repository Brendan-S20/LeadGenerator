import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts, Section, SitePage, SitePlan, type Action } from "@/lib/schemas/site";
import { loadFixture } from "@/lib/providers/models/fake";
import { renderSite } from "@/lib/render/html";
import { SECTION_FACTS, type PackId } from "@/lib/industry/packs";
import { unsupportedOffers } from "@/lib/industry/offers";
import { runQaGate, type Finding } from "./qa";
import { backedPlan } from "./run";

/**
 * INV-9, the unmarked claims. docs/07 "Offers and capability claims",
 * src/lib/industry/offers.ts.
 *
 * The claims array traces only the sentences a writer chose to file as claims.
 * "Free estimate", "24/7", "licensed and insured" and "Text Us" arrive
 * unfiled, in a button, a heading or a meta description, and each is a promise
 * the business has to keep. These tests hold the gate to reading every string
 * a reader sees, every action's target, the labels `ctaFor` refuses for this
 * record, and the section kinds that need a populated field behind them.
 */

const FIXTURES = join(__dirname, "__fixtures__");

const BASE = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Roofing LLC",
  displayName: "Test Roofing",
  phone: "(313) 555-0100",
  city: "Dearborn",
  services: [{ name: "Roof repair" }],
});

function page(sections: Array<Partial<Section> & Pick<Section, "kind" | "heading">>, extra: Partial<SitePage> = {}): SitePage {
  return SitePage.parse({
    path: "/",
    title: "Roof repair in Dearborn",
    metaDescription: "Roof repair in Dearborn. Call for a written price before any work starts on your home.",
    sections,
    ...extra,
  });
}

function gate(p: SitePage | SitePage[], facts: BusinessFacts = BASE, pack: PackId = "trades_replacement"): Finding[] {
  return runQaGate(Array.isArray(p) ? p : [p], facts, pack).findings.filter((f) => f.severity === "blocker");
}

const rule = (findings: Finding[], name: string) => findings.filter((f) => f.rule === name);
const offers = (findings: Finding[]) => rule(findings, "INV-9 unsupported-offer");

describe("the offer scan reads every string a reader sees", () => {
  const FREE = "Get a free estimate on your roof.";
  const cases: Array<[string, SitePage]> = [
    ["the title", page([{ kind: "hero", heading: "Roof repair" }], { title: "Free Estimate | Test Roofing" })],
    [
      "the meta description",
      page([{ kind: "hero", heading: "Roof repair" }], { metaDescription: `Roof repair in Dearborn. ${FREE} Call us today for a time.` }),
    ],
    ["a heading", page([{ kind: "hero", heading: "Free roof estimates" }])],
    ["an eyebrow", page([{ kind: "hero", heading: "Roof repair", eyebrow: "Free estimates" }])],
    ["a body", page([{ kind: "hero", heading: "Roof repair", body: FREE }])],
    ["a takeaway", page([{ kind: "hero", heading: "Roof repair", takeaways: [FREE] }])],
    ["an item", page([{ kind: "services", heading: "What we fix", items: [{ title: "Leaks", text: FREE, honest: false }] }])],
    ["an item meta", page([{ kind: "services", heading: "What we fix", items: [{ title: "Leaks", meta: "Free estimate", honest: false }] }])],
    ["a bullet", page([{ kind: "service_area", heading: "Where we work", bullets: [FREE] }])],
    ["a claim's own text", page([{ kind: "hero", heading: "Roof repair", claims: [{ text: "free estimates", sourceField: "services" }] }])],
    ["an action label", page([{ kind: "cta", heading: "Get a price", actions: [{ label: "Free Estimate", href: "/", kind: "form" }] }])],
  ];

  for (const [where, p] of cases) {
    it(`blocks a free offer in ${where} when the record carries none`, () => {
      const hits = offers(gate(p));
      expect(hits.length, where).toBeGreaterThan(0);
      expect(hits.every((h) => h.detail.includes("(free_offer)")), where).toBe(true);
    });
  }

  it("passes the same copy once the record carries that free offer", () => {
    const facts = { ...BASE, freeOffers: [{ kind: "estimate" as const }] };
    for (const [where, p] of cases) expect(offers(gate(p, facts)), where).toEqual([]);
  });

  it("does not let one free offer stand for another kind", () => {
    const facts = { ...BASE, freeOffers: [{ kind: "inspection" as const }] };
    expect(offers(gate(page([{ kind: "hero", heading: "Free estimates" }]), facts))).toHaveLength(1);
  });

  it("catches the capability claims the bare-listing page carried, on any section", () => {
    const p = page([
      { kind: "hero", heading: "Roof repair", body: "Licensed, bonded, insured. 24/7 emergency service." },
      { kind: "services", heading: "What we fix", items: [{ title: "Leaks", text: "Same-day repairs.", honest: false }] },
    ]);
    const claims = offers(gate(p)).map((f) => /\((\w+)\)/.exec(f.detail)![1]);
    for (const id of ["licensed", "insured", "bonded", "always_open", "emergency", "same_day"]) expect(claims).toContain(id);
  });

  it("reads typographic spellings the way the banned-phrase matcher does", () => {
    for (const body of ["We’re insured.", "Same‑day repairs.", "Walk‑ins welcome.", "Text us any time.", "Free estimates."]) {
      expect(offers(gate(page([{ kind: "hero", heading: "Roof repair", body }]))).length, JSON.stringify(body)).toBeGreaterThan(0);
    }
  });

  it("stays whole-word: a word that only contains an offer word is not an offer", () => {
    const body = "A carefree roof. Freestanding gutters. Textured shingles. Unlicensedly nothing.";
    expect(offers(gate(page([{ kind: "hero", heading: "Roof repair", body }])))).toEqual([]);
  });

  it("skips a non-offer question and a negation, which assert nothing (a free-offer question is caught, KK7-M1)", () => {
    const body = "Is the crew bonded? We do not offer financing.";
    expect(offers(gate(page([{ kind: "faq", heading: "Questions", body, items: [] }])))).toEqual([]);
  });
});

describe("actions: the target states a capability whatever the label says", () => {
  const withAction = (action: Action) => page([{ kind: "cta", heading: "Get a price", actions: [action] }]);

  it("blocks an sms: link under a neutral label when the record does not say the number takes texts", () => {
    const hits = offers(gate(withAction({ label: "Message", href: "sms:+13135550100", kind: "call" })));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.where).toContain('action "Message"');
    expect(hits[0]!.detail).toContain("sms:+13135550100");
  });

  it("blocks a text kind with a tel: target, and an smsto: target", () => {
    expect(offers(gate(withAction({ label: "Message", href: "tel:+13135550100", kind: "text" })))).toHaveLength(1);
    expect(offers(gate(withAction({ label: "Message", href: "smsto:+13135550100", kind: "call" })))).toHaveLength(1);
  });

  it("names a Text Us action once, not once for the label and again for the link", () => {
    const hits = offers(gate(withAction({ label: "Text Us", href: "sms:+13135550100", kind: "text" }), BASE, "trades_emergency"));
    expect(hits).toHaveLength(1);
  });

  it("passes both once acceptsTexts is true, and false is no better than absent", () => {
    const yes = { ...BASE, acceptsTexts: true };
    expect(offers(gate(withAction({ label: "Message", href: "sms:+13135550100", kind: "text" }), yes))).toEqual([]);
    expect(offers(gate(withAction({ label: "Text Us", href: "sms:+13135550100", kind: "text" }), yes))).toEqual([]);
    const no = { ...BASE, acceptsTexts: false };
    expect(offers(gate(withAction({ label: "Message", href: "sms:+13135550100", kind: "text" }), no))).toHaveLength(1);
  });
});

describe("populated means holding something", () => {
  const citing = (sourceField: string) => page([{ kind: "hero", heading: "Roof repair", claims: [{ text: "We answer", sourceField }] }]);

  it("a claim may not cite acceptsTexts: false, which states the absence of the capability", () => {
    expect(rule(gate(citing("acceptsTexts"), { ...BASE, acceptsTexts: false }), "INV-9 unsourced-claim")).toHaveLength(1);
    expect(rule(gate(citing("acceptsTexts"), { ...BASE, acceptsTexts: true }), "INV-9 unsourced-claim")).toEqual([]);
  });

  it("a claim may not cite empty hours", () => {
    expect(rule(gate(citing("hours"), BusinessFacts.parse({ ...BASE, hours: {} })), "INV-9 unsourced-claim")).toHaveLength(1);
    expect(rule(gate(citing("hours"), BusinessFacts.parse({ ...BASE, hours: { mon: "08:00-17:00" } })), "INV-9 unsourced-claim")).toEqual([]);
  });
});

describe("ctaFor(...).banned is the banned-label list, not the pack's raw list", () => {
  const labelled = (label: string) => page([{ kind: "cta", heading: "Get a price", actions: [{ label, href: "/", kind: "form" }] }]);

  it("bans the free label for a record without the offer, in words that say why", () => {
    const banned = rule(gate(labelled("Get My Free Estimate")), "cta banned-label");
    expect(banned).toHaveLength(1);
    expect(banned[0]!.detail).toContain("offer or capability this business's record does not carry");
  });

  it("allows it once freeOffers carries an estimate", () => {
    expect(rule(gate(labelled("Get My Free Estimate"), { ...BASE, freeOffers: [{ kind: "estimate" }] }), "cta banned-label")).toEqual([]);
  });

  it("bans Text Us on the emergency pack without acceptsTexts, and allows it with", () => {
    expect(rule(gate(labelled("Text Us"), BASE, "trades_emergency"), "cta banned-label")).toHaveLength(1);
    expect(rule(gate(labelled("Text Us"), { ...BASE, acceptsTexts: true }, "trades_emergency"), "cta banned-label")).toEqual([]);
  });

  it("keeps the pack's own bans and their wording", () => {
    const banned = rule(gate(labelled("Submit")), "cta banned-label");
    expect(banned).toHaveLength(1);
    expect(banned[0]!.detail).toContain("describes what the form does");
  });

  it("allows the neutral labels for a record we know nothing about", () => {
    expect(rule(gate(labelled("Get My Estimate")), "cta banned-label")).toEqual([]);
    expect(rule(gate(labelled("Book a Consultation"), BASE, "professional_b2b"), "cta banned-label")).toEqual([]);
  });
});

describe("free-offer terms sit with the offer (16 CFR 251.1(c))", () => {
  const terms = "For homes within 20 miles of Dearborn.";
  const withTerms = { ...BASE, freeOffers: [{ kind: "estimate" as const, terms }] };
  const free = { label: "Get My Free Estimate", href: "#contact", kind: "form" as const };

  /*
   * KK7-F1, as built in kk22b: the renderer draws the recorded terms directly
   * after every action carrying the free label (html.ts, `offer-terms`), and
   * the rendered gate proves it (qa-rendered-offer.test.ts). The text gate
   * holds the model to naming the offer only in a section that carries that
   * action, and never writing the terms itself.
   */
  it("blocks a section that names the drawn offer without the free action", () => {
    const found = rule(gate(page([{ kind: "hero", heading: "Free roof estimates" }]), withTerms), "INV-9 free-offer-terms");
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toBe("/ section[0] (hero)");
    expect(found[0]!.detail).toContain("Get My Free Estimate");
  });

  it("passes a section that names the offer and carries the free action, with no terms in the copy", () => {
    const p = page([{ kind: "hero", heading: "Free roof estimates", body: "We fix roofs.", actions: [free] }]);
    expect(rule(gate(p, withTerms), "INV-9 free-offer-terms")).toEqual([]);
    expect(rule(gate(p, withTerms), "INV-9 free-offer-terms-restated")).toEqual([]);
  });

  it("blocks the model restating the drawn terms, rewrapped or recased, anywhere on the page", () => {
    const beside = page([{ kind: "hero", heading: "Roof repair", body: "We fix roofs. for homes within 20 miles\nof Dearborn.", actions: [free] }]);
    expect(rule(gate(beside, withTerms), "INV-9 free-offer-terms-restated").map((f) => f.where)).toEqual(["/ section[0] (hero)"]);
    const meta = page([{ kind: "hero", heading: "Roof repair", body: "We fix roofs.", actions: [free] }], {
      metaDescription: `Roof repair in Dearborn. ${terms} Call for a written price first.`,
    });
    expect(rule(gate(meta, withTerms), "INV-9 free-offer-terms-restated").map((f) => f.where)).toEqual(["/ metaDescription"]);
  });

  it("every section that names the drawn offer carries the free action, each reported once", () => {
    const p = page([
      { kind: "hero", heading: "Free roof estimates", actions: [free] },
      { kind: "faq", heading: "Is the estimate free?", body: "Yes, every estimate is free." },
    ]);
    expect(rule(gate(p, withTerms), "INV-9 free-offer-terms").map((f) => f.where)).toEqual(["/ section[1] (faq)"]);
  });

  it("KK23-F1b: an offer with terms on record is never named in the title or meta description", () => {
    const titled = (actions: Action[]) => page([{ kind: "hero", heading: "Roof repair", body: "We fix roofs.", actions }], { title: "Free roof estimates in Dearborn" });
    // Even with the free action and its drawn terms on the page.
    expect(rule(gate(titled([free]), withTerms), "INV-9 free-offer-in-search-text").map((f) => f.where)).toEqual(["/ title"]);
    expect(rule(gate(titled([]), withTerms), "INV-9 free-offer-in-search-text").map((f) => f.where)).toEqual(["/ title"]);
    const meta = "Free estimates for roofs on the east side. Call Vandenberg Roofing.";
    const described = page([{ kind: "hero", heading: "Roof repair", body: "We fix roofs.", actions: [free] }], { metaDescription: meta });
    expect(rule(gate(described, withTerms), "INV-9 free-offer-in-search-text").map((f) => f.where)).toEqual(["/ metaDescription"]);
    // Must pass: the same meta description when the free estimate has no terms.
    const noTerms = { ...BASE, freeOffers: [{ kind: "estimate" as const }] };
    const found = gate(described, noTerms).filter((f) => f.rule.startsWith("INV-9 free-offer"));
    expect(found).toEqual([]);
    // An offer the site draws no button for is held the same way.
    const inspection = { ...BASE, freeOffers: [{ kind: "inspection" as const, terms: "One per home." }] };
    const inspected = page([{ kind: "hero", heading: "Free roof inspections", body: "One per home." }], { metaDescription: "Free roof inspections on the east side of Dearborn. Call Test Roofing for a time." });
    expect(rule(gate(inspected, inspection), "INV-9 free-offer-in-search-text").map((f) => f.where)).toEqual(["/ metaDescription"]);
  });

  it("a free offer the site does not draw still carries its own terms in the section's copy", () => {
    // trades_replacement draws the estimate offer; an inspection offer is not
    // behind any button, so its terms are the model's to write beside it.
    const inspection = { ...BASE, freeOffers: [{ kind: "inspection" as const, terms: "One per home." }] };
    expect(rule(gate(page([{ kind: "hero", heading: "Free roof inspections" }]), inspection), "INV-9 free-offer-terms")).toHaveLength(1);
    expect(rule(gate(page([{ kind: "hero", heading: "Free roof inspections", body: "One per home." }]), inspection), "INV-9 free-offer-terms")).toEqual([]);
    expect(rule(gate(page([{ kind: "hero", heading: "Free roof inspections", body: "One per home." }]), inspection), "INV-9 free-offer-terms-restated")).toEqual([]);
  });

  describe("KK23-F1a: no condition of the model's own in a sentence naming an offer with terms", () => {
    // Ruling kk23's probe record.
    const probe = {
      ...BASE,
      city: "St. Clair Shores",
      freeOffers: [
        { kind: "estimate" as const, terms: "Homes within 25 miles of St. Clair Shores" },
        { kind: "inspection" as const, terms: "One per household, with a signed estimate" },
      ],
    };
    const inHero = (body: string, facts: BusinessFacts = probe) =>
      rule(gate(page([{ kind: "hero", heading: "Roof repair", body, actions: [free] }]), facts), "INV-9 free-offer-condition");

    it("must block: the four probe sentences, in a section carrying the free action", () => {
      for (const sentence of [
        "Free estimates for homes within 10 miles.",
        "Free estimate with any roof replacement.",
        "Free estimate if you book this month.",
        "Free estimates, one per household.",
      ]) {
        expect({ sentence, hits: inHero(sentence).length > 0 }).toEqual({ sentence, hits: true });
      }
    });

    it("must pass: a plain offer, in a section carrying the free action", () => {
      for (const sentence of ["Get a free estimate.", "Ask us for a free estimate on your roof."]) {
        const p = page([{ kind: "hero", heading: "Roof repair", body: sentence, actions: [free] }]);
        expect({ sentence, found: gate(p, probe).filter((f) => f.rule.startsWith("INV-9 free-offer")) }).toEqual({ sentence, found: [] });
      }
    });

    it("reads every word on the closed list, and for only before the listed nouns", () => {
      const words = ["within", "only", "if", "when", "unless", "until", "with", "per", "minimum", "except", "excludes", "limit", "limited", "valid", "subject to", "must", "require", "requires", "required", "applies", "expires"];
      for (const w of words) expect({ w, hits: inHero(`Free estimate ${w} the roof.`).length }).toEqual({ w, hits: 1 });
      for (const n of ["homes", "new", "first", "customers", "members", "seniors", "residents"]) {
        expect({ n, hits: inHero(`Free estimates for ${n} here.`).length }).toEqual({ n, hits: 1 });
      }
      expect(inHero("Free estimates for your roof.")).toEqual([]);
      // A sentence that names no free offer is not read.
      expect(inHero("We only use GAF shingles.")).toEqual([]);
    });

    it("an offer with no button keeps its verbatim terms, and a condition inside them is not the model's", () => {
      const section = (body: string) =>
        rule(gate(page([{ kind: "hero", heading: "Roof repair", body, actions: [free] }]), probe), "INV-9 free-offer-condition");
      expect(section("Free roof inspections: One per household, with a signed estimate.")).toEqual([]);
      expect(section("Free roof inspections. One per household, with a signed estimate.")).toEqual([]);
      expect(section("Free roof inspections for new customers. One per household, with a signed estimate.")).toHaveLength(1);
    });

    it("asks nothing of an offer with no terms on record", () => {
      expect(inHero("Free estimate with any roof replacement.", { ...BASE, freeOffers: [{ kind: "estimate" as const }] })).toEqual([]);
    });
  });

  it("asks nothing of an offer with no terms on record, or a page with no offer", () => {
    expect(rule(gate(page([{ kind: "hero", heading: "Free roof estimates" }]), { ...BASE, freeOffers: [{ kind: "estimate" }] }), "INV-9 free-offer-terms")).toEqual([]);
    expect(rule(gate(page([{ kind: "hero", heading: "Roof repair" }]), withTerms), "INV-9 free-offer-terms")).toEqual([]);
  });
});

describe("SECTION_FACTS: a section with no backing fact cannot render", () => {
  it("blocks every listed kind whose fields are all empty, and passes each once one is populated", () => {
    const filled: Partial<Record<keyof BusinessFacts, unknown>> = {
      responsePromise: "Within 2 hours",
      priceRanges: [{ label: "Repair", low: 300, high: 900 }],
      diagnosticFee: "$89",
      financing: "Third party, 9.99% APR, 60 months",
      warranty: "10 years on labor",
      gallery: [{ caption: "Tear-off", town: "Dearborn" }],
      brands: ["Test Roofing House Line"],
      hours: { mon: "08:00-17:00" },
      specialties: ["Slate"],
      people: [{ name: "Pat" }],
      insuranceAccepted: ["Delta"],
    };
    for (const [kind, fields] of Object.entries(SECTION_FACTS) as [Section["kind"], readonly (keyof BusinessFacts)[]][]) {
      const p = page([{ kind, heading: "A section", prices: kind === "pricing" || kind === "fees" ? [{ label: "Repair", low: 1, high: 2 }] : [] }]);
      expect(rule(gate(p), "INV-9 section-without-facts"), kind).toHaveLength(1);
      for (const field of fields) {
        const facts = BusinessFacts.parse({ ...BASE, [field]: filled[field] });
        expect(rule(gate(p, facts), "INV-9 section-without-facts"), `${kind} with ${field}`).toEqual([]);
      }
    }
  });

  it("blocks a results section whatever the record holds, because no field records outcomes", () => {
    const facts = BusinessFacts.parse({ ...BASE, people: [{ name: "Pat" }], priceRanges: [{ label: "Repair", low: 1, high: 2 }] });
    const found = rule(gate(page([{ kind: "results", heading: "Results" }]), facts, "professional_b2b"), "INV-9 section-without-facts");
    expect(found).toHaveLength(1);
    expect(found[0]!.detail).toContain("can only be invented");
  });

  it("treats empty hours as no hours", () => {
    const facts = BusinessFacts.parse({ ...BASE, hours: {} });
    expect(rule(gate(page([{ kind: "showroom", heading: "Visit us" }]), facts, "showroom_retail"), "INV-9 section-without-facts")).toHaveLength(1);
  });

  it("leaves unlisted kinds alone", () => {
    expect(rule(gate(page([{ kind: "hero", heading: "Roof repair" }, { kind: "faq", heading: "Questions" }])), "INV-9 section-without-facts")).toEqual([]);
  });
});

describe("backedPlan: PLAN's unbacked sections never reach WRITE", () => {
  const plan = (sections: SitePlan["pages"][number]["sections"], more: SitePlan["pages"] = []): SitePlan =>
    SitePlan.parse({
      tone: "plainspoken",
      theme: "ironwood",
      pack: "trades_replacement",
      pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Calls", sections }, ...more],
    });

  it("drops financing with no financing fact and results always, keeping order", () => {
    const out = backedPlan(plan(["hero", "financing", "services", "results", "faq"]), BASE);
    expect(out.pages[0]!.sections).toEqual(["hero", "services", "faq"]);
  });

  it("keeps a listed kind once its field is populated", () => {
    const facts = BusinessFacts.parse({ ...BASE, financing: "Third party, 9.99% APR" });
    expect(backedPlan(plan(["hero", "financing"]), facts).pages[0]!.sections).toEqual(["hero", "financing"]);
  });

  it("drops a page left with no section, and never cuts a plan to no pages", () => {
    const extra = [{ path: "/results", title: "Results", navLabel: "Results", purpose: "x", sections: ["results" as const] }];
    expect(backedPlan(plan(["hero"], extra), BASE).pages.map((p) => p.path)).toEqual(["/"]);
    const only = SitePlan.parse({ ...plan(["hero"]), pages: extra });
    expect(backedPlan(only, BASE)).toEqual(only);
  });

  it("changes no recorded fixture plan", () => {
    for (const slug of ["wendlecote-plumbing", "varrowmere-electric", "thornquay-auto-repair", "quarrenby-marine", "birchcombe-cabinet-works", "tallypine-bookkeeping", "vandenberg-roofing", "bare-listing"]) {
      const facts = BusinessFacts.parse(loadFixture(join(FIXTURES, slug), "facts.json"));
      const recorded = SitePlan.parse(loadFixture(join(FIXTURES, slug), "plan.json"));
      expect(backedPlan(recorded, facts), slug).toEqual(recorded);
    }
  });
});

describe("the renderer's call bar links a text only when the record says texts are answered", () => {
  const render = (facts: BusinessFacts) => {
    const p = page([{ kind: "hero", heading: "Burst pipe?" }]);
    const plan = SitePlan.parse({
      tone: "plainspoken",
      theme: "dispatch",
      pack: "trades_emergency",
      pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Calls", sections: ["hero"] }],
    });
    return renderSite({ facts, plan, pages: [p], activePath: "/", siteUrl: "https://example.test" });
  };
  const bar = (html: string) => /<div class="callbar">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";

  it("has no sms: link without acceptsTexts, or with it false", () => {
    for (const facts of [BASE, { ...BASE, acceptsTexts: false }]) {
      const html = render(facts);
      expect(bar(html)).toContain('href="tel:+13135550100"');
      expect(html).not.toContain("sms:");
    }
  });

  it("has one with acceptsTexts true", () => {
    expect(bar(render({ ...BASE, acceptsTexts: true }))).toContain('href="sms:+13135550100"');
  });
});

/**
 * Compliance ruling 2026-09-29 (sprint kk7), docs/03: four merge conditions
 * found by probing `unsupportedOffers` against a record holding a licence and
 * nothing else, and N1. Each was planted here before the fix and failed first.
 */
describe("kk7 merge conditions", () => {
  const LICENSED = BusinessFacts.parse({ ...BASE, licenses: [{ kind: "Residential builder", number: "2101000000" }] });
  const claims = (text: string, facts: BusinessFacts = LICENSED) => unsupportedOffers(text, facts).map((h) => h.claim);

  it("KK7-M1: a question still makes a free offer or a texting offer", () => {
    expect(claims("Need a free estimate?")).toEqual(["free_offer"]);
    expect(claims("Want to text us?")).toEqual(["text_us"]);
    // Other claims keep the question exemption: asking is not asserting.
    expect(claims("Is the crew insured?")).toEqual([]);
    expect(offers(gate(page([{ kind: "hero", heading: "Need a free estimate?" }]), LICENSED))).toHaveLength(1);
  });

  it("KK7-M2: insured, however written, needs insuranceLiability", () => {
    for (const text of ["Licensed & Insured", "Licensed. Insured.", "Insured", "Our crew is insured."]) {
      expect(claims(text), text).toContain("insured");
    }
    expect(claims("Licensed & Insured", { ...LICENSED, insuranceLiability: "$2M general liability" })).toEqual([]);
  });

  it("KK7-M2: insured patients, clients, drivers and vehicles are not a claim about the business", () => {
    for (const text of ["We see insured patients.", "Insured clients pay the copay.", "Insured drivers only.", "Insured vehicles are towed free of the deductible."]) {
      expect(claims(text), text).not.toContain("insured");
    }
  });

  it("KK7-M3: call or text, and text or call, need acceptsTexts", () => {
    expect(claims("Call or text (313) 555-0100.")).toEqual(["text_us"]);
    expect(claims("Text or call any time.")).toEqual(["text_us"]);
    expect(claims("Call or text (313) 555-0100.", { ...LICENSED, acceptsTexts: true })).toEqual([]);
  });

  it("KK7-M4: in copy, a negation switches a claim off only directly before it or before offer, provide, give or charge", () => {
    expect(claims("No job too small free estimates")).toEqual(["free_offer"]);
    expect(claims("No hassle same-day service")).toEqual(["same_day"]);
    // Still negations:
    expect(claims("We do not offer financing.")).toEqual([]);
    expect(claims("We don't provide emergency service.")).toEqual([]);
    expect(claims("We never give free estimates.")).toEqual([]);
    expect(claims("No same-day service.")).toEqual([]);
  });

  it("KK7-M4: the facts side keeps the wider reach, so a negated fact never supports a claim", () => {
    const facts = { ...LICENSED, responsePromise: "We cannot promise same-day service." };
    expect(claims("A plumber comes the same day.", facts)).toEqual(["same_day"]);
  });

  it("N1: estimates at no cost, and we never charge for estimates, are free offers", () => {
    expect(claims("Estimates at no cost.")).toEqual(["free_offer"]);
    expect(claims("We never charge for estimates.")).toEqual(["free_offer"]);
    expect(claims("Estimates at no cost.", { ...LICENSED, freeOffers: [{ kind: "estimate" }] })).toEqual([]);
  });
});

/**
 * KK27-T1 through the gate: the title row reads every surface the offer scan
 * reads, with no wiring of its own (offers.ts `licensed_title`).
 */
describe("KK27-T1: a licensed title on every surface", () => {
  const tally = BusinessFacts.parse({ ...BASE, legalName: "Tally Books LLC", displayName: "Tally Books", practiceArea: "bookkeeping" });
  const licensed = BusinessFacts.parse({ ...tally, licenses: [{ kind: "Certified Public Accountant", number: "1101000000" }] });
  const titled = (f: BusinessFacts, p: SitePage) =>
    gate(p, f, "professional_b2b").filter((x) => x.rule === "INV-9 unsupported-offer" && x.detail.includes("(licensed_title)"));
  const surfaces: Array<[string, SitePage]> = [
    ["title", page([{ kind: "hero", heading: "Bookkeeping" }], { title: "Tally Books, CPA" })],
    ["metaDescription", page([{ kind: "hero", heading: "Bookkeeping" }], { metaDescription: "Certified public accountants in Wayne County. Monthly books and payroll, priced before we start." })],
    ["heading", page([{ kind: "hero", heading: "Our CPA reviews every return" }])],
    ["body", page([{ kind: "hero", heading: "Bookkeeping", body: "Enrolled agents on staff." }])],
    ["signal", page([{ kind: "hero", heading: "Bookkeeping", signals: [{ value: "CPA", label: "on every file", sourceField: "displayName" }] }])],
    ["action", page([{ kind: "hero", heading: "Bookkeeping", actions: [{ label: "Talk to a CPA", href: "#contact", kind: "form" }] }])],
  ];

  it("blocks on every surface with no licence, and passes each with a CPA licence except the enrolled agent", () => {
    for (const [where, p] of surfaces) {
      expect({ where, hits: titled(tally, p).length > 0 }).toEqual({ where, hits: true });
      expect({ where, hits: titled(licensed, p).length > 0 }).toEqual({ where, hits: where === "body" });
    }
  });
});

/** KK28-N1 through the gate: a record-level blocker, whatever the copy says. */
describe("KK28-N1: a licensed title in the recorded name", () => {
  const smith = (extra: Record<string, unknown> = {}) =>
    BusinessFacts.parse({ ...BASE, legalName: "Smith Books LLC", displayName: "Smith CPA", ...extra });
  const plain = page([{ kind: "hero", heading: "Bookkeeping", body: "We keep your books." }]);
  const named = (f: BusinessFacts) => runQaGate([plain], f, "professional_b2b").findings.filter((x) => x.rule === "INV-9 licensed-title-in-name");

  it("must refuse: Smith CPA with no licence, even when no page says CPA", () => {
    const found = named(smith());
    expect(found).toHaveLength(1);
    expect(found[0]!.severity).toBe("blocker");
    expect(found[0]!.where).toBe("business_facts.displayName");
    expect(runQaGate([plain], smith(), "professional_b2b").passed).toBe(false);
  });

  it("must pass: Smith CPA with a Michigan CPA licence on record", () => {
    expect(named(smith({ licenses: [{ kind: "Michigan Certified Public Accountant", number: "1101000000" }] }))).toEqual([]);
  });

  it("asks nothing of a name with no licensed title", () => {
    expect(named(BASE)).toEqual([]);
  });
});
