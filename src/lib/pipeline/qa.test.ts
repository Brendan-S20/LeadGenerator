import { describe, expect, it } from "vitest";
import { runQaGate } from "./qa";
import type { BusinessFacts, SitePage } from "@/lib/schemas/site";

const facts: BusinessFacts = {
  tenantId: "00000000-0000-0000-0000-000000000001",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  serviceArea: ["Grosse Pointe", "St. Clair Shores"],
  services: [{ name: "Roof replacement" }],
  differentiators: [],
  licenses: [],
  yearFounded: 1998,
};

function page(over: Partial<SitePage["sections"][number]>): SitePage {
  return {
    path: "/",
    title: "Vandenberg Roofing",
    metaDescription:
      "Roof replacement and repair in Grosse Pointe and St. Clair Shores, family run since 1998.",
    sections: [
      {
        kind: "hero",
        heading: "Roofing in Grosse Pointe",
        body: "We replace and repair roofs.",
        claims: [],
        items: [],
        bullets: [],
        ...over,
      },
    ],
  };
}

describe("QA gate", () => {
  it("passes clean copy whose claims trace to confirmed facts", () => {
    const report = runQaGate(
      [
        page({
          body: "Call (313) 884-0142 for a roof estimate.",
          claims: [{ text: "Family run since 1998", sourceField: "yearFounded" }],
        }),
      ],
      facts,
    );
    expect(report.findings).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("blocks a claim citing a field that is empty in the confirmed record", () => {
    const report = runQaGate(
      [page({ claims: [{ text: "Award winning crew", sourceField: "differentiators" }] })],
      facts,
    );
    expect(report.passed).toBe(false);
    expect(report.findings[0]?.rule).toBe("INV-9 unsourced-claim");
  });

  it("blocks a claim citing a field that does not exist at all", () => {
    const report = runQaGate(
      [page({ claims: [{ text: "GAF Master Elite certified", sourceField: "certifications" }] })],
      facts,
    );
    expect(report.passed).toBe(false);
  });

  it("blocks em dashes", () => {
    const report = runQaGate([page({ body: "We show up on time \u2014 every time." })], facts);
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.rule === "style em-dash")).toBe(true);
  });

  it("blocks AI tells", () => {
    const report = runQaGate(
      [page({ body: "In today's fast-paced world, roofing matters." })],
      facts,
    );
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.rule === "style ai-tell")).toBe(true);
  });

  it("blocks placeholder text", () => {
    const report = runQaGate([page({ body: "[INSERT TAGLINE HERE]" })], facts);
    expect(report.passed).toBe(false);
  });

  it("blocks a phone number that does not match the confirmed record", () => {
    const report = runQaGate([page({ body: "Call us at (313) 555-0000 today." })], facts);
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.rule === "contact-mismatch")).toBe(true);
  });
});
