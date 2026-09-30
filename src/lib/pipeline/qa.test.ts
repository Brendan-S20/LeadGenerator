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
