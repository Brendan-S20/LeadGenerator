import { describe, expect, it } from "vitest";
import { runQaGate } from "./qa";
import { BusinessFacts, SitePage } from "@/lib/schemas/site";

/**
 * The rules that came out of tearing down thirty leading sites in five
 * verticals. docs/10-teardowns.md.
 *
 * Every one of these is a defect I found live on a site that ranks or that wins
 * awards, which is the point: these are not hypothetical failures.
 */

const facts = BusinessFacts.parse({
  tenantId: "00000000-0000-0000-0000-000000000002",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  street: "19340 Mack Ave",
  region: "MI",
  serviceArea: ["St. Clair Shores"],
  services: [{ name: "Roof replacement" }],
  licenses: [{ kind: "Michigan Residential Builder", number: "2102214887" }],
  priceRanges: [{ label: "Roof replacement", low: 11000, high: 19000 }],
  gallery: [{ caption: "Tear off", town: "Eastpointe" }],
  yearFounded: 1998,
});

function page(section: Record<string, unknown>): SitePage {
  return SitePage.parse({
    path: "/",
    title: "Vandenberg Roofing",
    metaDescription: "Roof replacement and repair in the Grosse Pointes and St. Clair Shores, since 1998.",
    sections: [{ claims: [], ...section }],
  });
}

const rules = (p: SitePage) => runQaGate([p], facts, "trades_replacement").findings.map((f) => f.rule);

describe("teardown rules", () => {
  it("blocks the default template headings every builder ships", () => {
    // Observed on most of the thirty sites. "Our Services" tells the reader nothing.
    expect(rules(page({ kind: "services", heading: "Our Services" }))).toContain("copy default-heading");
    expect(rules(page({ kind: "process", heading: "Why Choose Us" }))).toContain("copy default-heading");
  });

  it("blocks an FAQ entry that is not a question", () => {
    const found = rules(
      page({ kind: "faq", heading: "What people ask before they call", items: [{ title: "Roof Costs" }] }),
    );
    expect(found).toContain("copy faq-not-a-question");
  });

  it("blocks a single abstract noun as a value proposition", () => {
    // "Quality / Reliability / Honesty" was live on a leading HVAC site.
    const found = rules(
      page({ kind: "trust_bar", heading: "What you get", items: [{ title: "Quality" }, { title: "Honesty" }] }),
    );
    expect(found.filter((r) => r === "copy abstract-value-prop")).toHaveLength(2);
  });

  it("blocks a pricing section that raises price and then refuses it", () => {
    // A leading Detroit roofer ships a section titled "Pricing Factors" with no
    // number in it. Raising the subject and refusing it is worse than silence.
    const found = rules(
      page({
        kind: "pricing",
        heading: "What moves the cost of a roof",
        body: "Several factors affect the final number.",
      }),
    );
    expect(found).toContain("pricing empty-price-section");
  });

  it("blocks financing copy with no terms", () => {
    const found = rules(
      page({ kind: "financing", heading: "Ways to pay for it", body: "Flexible financing is available." }),
    );
    expect(found).toContain("pricing empty-financing-section");
  });

  it("blocks a hand-typed review count", () => {
    const found = rules(
      page({
        kind: "trust_bar",
        heading: "The numbers",
        signals: [{ value: "1,453", label: "Google reviews", sourceField: "jobsCompleted" }],
      }),
    );
    expect(found).toContain("proof hand-typed-review-count");
  });

  it("blocks the Michigan prohibited solicitations", () => {
    // R 338.1532(2) bars bonuses contingent on displaying the dwelling or on
    // referrals. Both are standard roofing offers.
    expect(rules(page({ kind: "cta", heading: "Save on your roof", body: "We pay your deductible." }))).toContain(
      "INV-11 prohibited-offer",
    );
    expect(
      rules(page({ kind: "cta", heading: "Save on your roof", body: "Let us put a sign in your yard for $500 off." })),
    ).toContain("INV-11 prohibited-offer");
    expect(
      rules(page({ kind: "process", heading: "How claims work", body: "We will handle the insurance claim for you." })),
    ).toContain("INV-11 prohibited-offer");
  });

  it("blocks a call to action pointing at a page that does not exist", () => {
    // Three of six leading trade sites 404 on their own primary conversion path.
    const found = rules(
      page({
        kind: "cta",
        heading: "Get a number on it",
        // The neutral label: "Free" is an offer, allowed only from the record (INV-9).
        actions: [{ label: "Get My Estimate", href: "/estimate", kind: "form" }],
      }),
    );
    expect(found).toContain("link internal-404");
    expect(found).not.toContain("INV-9 unsupported-offer");
  });

  it("blocks a trades site with no published price ranges", () => {
    const thin = BusinessFacts.parse({ ...facts, priceRanges: [] });
    const report = runQaGate(
      [page({ kind: "hero", heading: "Roofing since 1998" })],
      thin,
      "trades_replacement",
    );
    const missing = report.findings.filter((f) => f.rule === "pack missing-required-data");
    expect(missing.some((f) => f.where.includes("priceRanges"))).toBe(true);
  });

  it("blocks a Michigan builder with no licence number", () => {
    const unlicensed = BusinessFacts.parse({ ...facts, region: "MI", licenses: [{ kind: "Michigan Residential Builder" }] });
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], unlicensed, "trades_replacement");
    const blockers = report.findings.filter((f) => f.severity === "blocker").map((f) => f.rule);
    expect(blockers).toContain("INV-11 mi-builder-license");
    expect(report.findings.some((f) => f.rule === "INV-11 state-license-display")).toBe(false);
  });

  it("reads the state by full name too", () => {
    const unlicensed = BusinessFacts.parse({ ...facts, region: "Michigan", street: undefined, licenses: [{ kind: "Residential Builder" }] });
    const rules = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], unlicensed, "trades_replacement").findings.map((f) => f.rule);
    expect(rules).toContain("INV-11 mi-builder-license");
    expect(rules).toContain("INV-11 mi-builder-address");
  });

  it("never blocks on the licence outside a state with a rule, and warns instead", () => {
    const unlicensed = BusinessFacts.parse({ ...facts, region: "OK", street: undefined, licenses: [{ kind: "Residential Builder" }] });
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], unlicensed, "trades_replacement");
    expect(report.findings.some((f) => f.rule.startsWith("INV-11 mi-builder"))).toBe(false);
    const reminder = report.findings.find((f) => f.rule === "INV-11 state-license-display");
    expect(reminder?.severity).toBe("warning");
    expect(reminder?.detail).toBe("Check this state's license display rule before publishing.");
  });

  it("blocks when the state is missing, for a pack some state has a rule for", () => {
    // A Michigan roofer whose region was never extracted must not publish
    // without the license number and street.
    const noState = BusinessFacts.parse({ ...facts, region: undefined, licenses: [{ kind: "Residential Builder" }] });
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], noState, "trades_replacement");
    const unknown = report.findings.find((f) => f.rule === "INV-11 state-unknown");
    expect(unknown?.severity).toBe("blocker");
    expect(unknown?.where).toBe("business_facts.region");
    expect(unknown?.detail).toBe("Add the business's state before publishing.");
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.rule === "INV-11 state-license-display")).toBe(false);
  });

  it("blocks when the state is unreadable", () => {
    for (const region of ["Ontario", "zz"]) {
      const odd = BusinessFacts.parse({ ...facts, region });
      const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], odd, "trades_replacement");
      const unknown = report.findings.find((f) => f.rule === "INV-11 state-unknown");
      expect(unknown?.severity, region).toBe("blocker");
      expect(unknown?.detail, region).toBe("Add the business's state before publishing.");
      expect(report.findings.some((f) => f.rule === "INV-11 state-license-display"), region).toBe(false);
    }
  });

  it("warns and does not block in a known state with no rule", () => {
    const ok = BusinessFacts.parse({ ...facts, region: "OK" });
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], ok, "trades_replacement");
    const inv11 = report.findings.filter((f) => f.rule.startsWith("INV-11"));
    expect(inv11.map((f) => f.rule)).toEqual(["INV-11 state-license-display"]);
    expect(inv11[0]?.severity).toBe("warning");
  });

  // The pack asks for `licenses` only where a state rule does (ADR-0033, issue #43).
  const missingLicences = (region: string | undefined) => {
    const roofer = BusinessFacts.parse({ ...facts, region, street: undefined, licenses: [] });
    return runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], roofer, "trades_replacement").findings.filter(
      (f) => f.rule === "pack missing-required-data" && f.where === "business_facts.licenses",
    );
  };

  it("passes a Georgia roofer with no licence on the required data, with the reminder only", () => {
    expect(missingLicences("GA")).toEqual([]);
    const roofer = BusinessFacts.parse({ ...facts, region: "GA", street: undefined, licenses: [] });
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], roofer, "trades_replacement");
    const inv11 = report.findings.filter((f) => f.rule.startsWith("INV-11"));
    expect(inv11.map((f) => `${f.severity} ${f.rule}`)).toEqual(["warning INV-11 state-license-display"]);
  });

  it("blocks a Michigan roofer with no licence", () => {
    const found = missingLicences("MI");
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("blocker");
  });

  it("still blocks a roofer with no licence while the state is unknown", () => {
    expect(missingLicences(undefined).map((f) => f.severity)).toEqual(["blocker"]);
  });

  it("passes a Michigan builder with a license number and street", () => {
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], facts, "trades_replacement");
    expect(report.findings.some((f) => f.rule.startsWith("INV-11"))).toBe(false);
  });

  it("gives neither finding to a pack with no state rule and no region", () => {
    const noState = BusinessFacts.parse({ ...facts, region: undefined });
    const report = runQaGate([page({ kind: "hero", heading: "Boat repair since 1998" })], noState, "auto_marine");
    expect(report.findings.some((f) => f.rule === "INV-11 state-unknown")).toBe(false);
    expect(report.findings.some((f) => f.rule === "INV-11 state-license-display")).toBe(false);
  });
});

describe("the named methodology", () => {
  const withMethod = BusinessFacts.parse({
    ...facts,
    methodology: {
      name: "The Deck Check",
      promise: "You see photos of what is under your shingles before anything comes off.",
      steps: [{ title: "We come look" }, { title: "You see the photos" }, { title: "You get a price" }],
    },
  });

  function site(servicePageMentions: boolean): SitePage[] {
    const faq = {
      kind: "faq",
      heading: "The questions worth asking",
      items: [
        { title: "How many estimates should I get?", text: "Three.", honest: true },
        { title: "How long does it take?", text: "A day or two." },
        { title: "Do I need to be home?", text: "No." },
      ],
    };
    return [
      SitePage.parse({
        path: "/",
        title: "Vandenberg Roofing",
        metaDescription: "Roof replacement and repair in the Grosse Pointes and St. Clair Shores, since 1998.",
        sections: [{ kind: "process", heading: "How a job goes", body: "We call it the Deck Check." }],
      }),
      SitePage.parse({
        path: "/roof-replacement",
        title: "Roof Replacement",
        metaDescription: "What a roof replacement costs in the Grosse Pointes, and what is included in the price.",
        sections: [
          {
            kind: "hero",
            heading: "What a roof replacement costs",
            body: servicePageMentions ? "We call it the Deck Check." : "We do good work.",
            takeaways: ["Typical replacement is $11,000 to $19,000"],
          },
          faq,
        ],
      }),
    ];
  }

  it("blocks a named process that does not reach the service page", () => {
    // The best single idea on any Michigan site in the teardown, undone by its
    // own author failing to carry it one page across.
    const report = runQaGate(site(false), withMethod, "trades_replacement");
    expect(report.findings.some((f) => f.rule === "methodology not-propagated")).toBe(true);
  });

  it("passes when the name carries across, article or not", () => {
    const report = runQaGate(site(true), withMethod, "trades_replacement");
    expect(report.findings.some((f) => f.rule === "methodology not-propagated")).toBe(false);
  });
});

describe("service page architecture", () => {
  const servicePage = (items: Array<Record<string, unknown>>) =>
    SitePage.parse({
      path: "/roof-replacement",
      title: "Roof Replacement",
      metaDescription: "What a roof replacement costs in the Grosse Pointes, and what is included in the price.",
      sections: [
        { kind: "hero", heading: "Roof replacement", takeaways: ["Typical replacement is $11,000 to $19,000"] },
        { kind: "faq", heading: "The questions worth asking", items },
      ],
    });

  it("blocks a service page with fewer than three customer questions", () => {
    const report = runQaGate([servicePage([{ title: "How long does it take?" }])], facts, "trades_replacement");
    expect(report.findings.some((f) => f.rule === "service-page no-questions")).toBe(true);
  });

  it("blocks a service page where no answer could send the reader elsewhere", () => {
    const report = runQaGate(
      [
        servicePage([
          { title: "How long does it take?" },
          { title: "Do I need to be home?" },
          { title: "What about my landscaping?" },
        ]),
      ],
      facts,
      "trades_replacement",
    );
    expect(report.findings.some((f) => f.rule === "service-page no-honest-question")).toBe(true);
  });

  it("passes when one question is answered against interest", () => {
    const report = runQaGate(
      [
        servicePage([
          { title: "How many estimates should I get?", text: "Three, and ask all of them about decking.", honest: true },
          { title: "How long does it take?" },
          { title: "Do I need to be home?" },
        ]),
      ],
      facts,
      "trades_replacement",
    );
    expect(report.findings.some((f) => f.rule.startsWith("service-page"))).toBe(false);
  });

  it("warns when a service page has no takeaways block", () => {
    const page = SitePage.parse({
      path: "/roof-repair",
      title: "Roof Repair",
      metaDescription: "Roof leak repair in the Grosse Pointes, St. Clair Shores and Harper Woods, Michigan.",
      sections: [
        { kind: "hero", heading: "Roof repair" },
        {
          kind: "faq",
          heading: "The questions worth asking",
          items: [
            { title: "Is this a repair or a replacement?", honest: true },
            { title: "What does it cost?" },
            { title: "Can it wait?" },
          ],
        },
      ],
    });
    const report = runQaGate([page], facts, "trades_replacement");
    expect(report.findings.some((f) => f.rule === "service-page no-takeaways")).toBe(true);
  });
});
