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
        actions: [{ label: "Get My Free Estimate", href: "/free-estimate", kind: "form" }],
      }),
    );
    expect(found).toContain("link internal-404");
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
    const unlicensed = BusinessFacts.parse({ ...facts, licenses: [{ kind: "Michigan Residential Builder" }] });
    const report = runQaGate([page({ kind: "hero", heading: "Roofing since 1998" })], unlicensed, "trades_replacement");
    expect(report.findings.some((f) => f.rule === "INV-11 mi-builder-license")).toBe(true);
  });
});
