import { describe, expect, it } from "vitest";
import { runQaGate, type QaSurface } from "./qa";
import { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { licenseRuleFor, ruleCoversLicense } from "@/lib/industry/state-rules";
import { licenseNumbersIn, unrecordedLicenseNumbers } from "@/lib/industry/offers";

/**
 * Issue #227. The Michigan builder rule (R 338.1532(1)) holds a license whose
 * kind is generic, and a license number in copy must equal one on record.
 */

const base = {
  tenantId: "00000000-0000-0000-0000-000000000227",
  legalName: "CR Test Roofing LLC",
  displayName: "CR Test Roofing",
  phone: "(313) 555-0142",
  street: "19340 Mack Ave",
  region: "MI",
  serviceArea: ["St. Clair Shores"],
  services: [{ name: "Roof replacement" }],
  licenses: [{ kind: "License", number: "TEST-000000" }],
  priceRanges: [{ label: "Roof replacement", low: 11000, high: 19000 }],
  gallery: [{ caption: "Tear off", town: "Eastpointe" }],
};

function hero(body?: string): SitePage {
  return SitePage.parse({
    path: "/",
    title: "CR Test Roofing",
    metaDescription: "Roof replacement and repair in St. Clair Shores and the Grosse Pointes.",
    sections: [{ kind: "hero", heading: "Roofs for St. Clair Shores", body, claims: [] }],
  });
}

const SURFACES: QaSurface[] = ["preview", "publish"];

function run(facts: Record<string, unknown>, surface: QaSurface, body?: string) {
  return runQaGate([hero(body)], BusinessFacts.parse(facts), "trades_replacement", undefined, surface);
}

const blockers = (r: ReturnType<typeof run>) => r.findings.filter((f) => f.severity === "blocker").map((f) => f.rule);

describe("issue #227: MI builder rule on a generic license kind", () => {
  it.each(SURFACES)("blocks %s for a generic-kind MI license with no street", (surface) => {
    // The production shape: kind "License", region MI, no street.
    const r = run({ ...base, street: undefined }, surface);
    expect(blockers(r)).toContain("INV-11 mi-builder-address");
    expect(r.passed).toBe(false);
  });

  it.each(SURFACES)("blocks %s for an empty or unknown kind with no number", (surface) => {
    for (const kind of ["", "  ", "State license", "Contractor"]) {
      const r = run({ ...base, licenses: [{ kind }] }, surface);
      expect(blockers(r), kind).toContain("INV-11 mi-builder-license");
      expect(r.passed, kind).toBe(false);
    }
  });

  it.each(SURFACES)("blocks %s when the licensed name is blank", (surface) => {
    const r = run({ ...base, legalName: " ", displayName: "" }, surface);
    expect(blockers(r)).toContain("INV-11 mi-builder-name");
  });

  it.each(SURFACES)("holds no INV-11 builder finding on %s for a generic kind with name, number and street", (surface) => {
    const r = run(base, surface);
    expect(r.findings.some((f) => f.rule.startsWith("INV-11"))).toBe(false);
  });

  it("does not force a clearly different license kind through the builder rule", () => {
    for (const kind of ["Electrical Contractor", "Master Plumber", "Mechanical Contractor (HVAC)", "Boiler installer"]) {
      const r = run({ ...base, street: undefined, licenses: [{ kind }] }, "publish");
      expect(r.findings.some((f) => f.rule.startsWith("INV-11 mi-builder")), kind).toBe(false);
    }
  });

  it("still holds a generic license beside a different kind", () => {
    const r = run({ ...base, street: undefined, licenses: [{ kind: "Electrical Contractor", number: "6110000" }, { kind: "License" }] }, "publish");
    expect(blockers(r)).toEqual(expect.arrayContaining(["INV-11 mi-builder-license", "INV-11 mi-builder-address"]));
  });

  it("reads the kind: named, other, or generic", () => {
    const rule = licenseRuleFor("MI", "trades_replacement")!;
    expect(ruleCoversLicense(rule, "Residential Builder")).toBe(true);
    expect(ruleCoversLicense(rule, "Maintenance and Alteration")).toBe(true);
    expect(ruleCoversLicense(rule, "License")).toBe(true);
    expect(ruleCoversLicense(rule, "")).toBe(true);
    expect(ruleCoversLicense(rule, undefined)).toBe(true);
    expect(ruleCoversLicense(rule, "Electrical Contractor")).toBe(false);
    expect(ruleCoversLicense(rule, "Plumbing")).toBe(false);
  });
});

describe("issue #227: license numbers in copy must be on record", () => {
  it.each(SURFACES)("blocks %s when copy cites License #9999999 and the record holds TEST-000000", (surface) => {
    const r = run(base, surface, "Licensed in Michigan. License #9999999.");
    const hit = r.findings.find((f) => f.rule === "INV-9 license-number-not-on-record");
    expect(hit?.severity).toBe("blocker");
    expect(hit?.detail).toContain("License #9999999");
    expect(r.passed).toBe(false);
  });

  it.each(SURFACES)("passes %s when copy cites the exact number on record", (surface) => {
    for (const body of ["License #TEST-000000.", "Lic. No. test-000000.", "License number: # TEST-000000."]) {
      const r = run(base, surface, body);
      expect(r.findings.some((f) => f.rule === "INV-9 license-number-not-on-record"), body).toBe(false);
    }
  });

  it("blocks a license number in the title or meta description", () => {
    const page = SitePage.parse({ ...hero(), metaDescription: "Roof replacement and repair in St. Clair Shores. Lic. No. 2102214887." });
    const r = runQaGate([page], BusinessFacts.parse(base), "trades_replacement", undefined, "publish");
    expect(r.findings.find((f) => f.rule === "INV-9 license-number-not-on-record")?.where).toBe("/ metaDescription");
  });

  it("blocks any license number when no number is on record", () => {
    expect(unrecordedLicenseNumbers("License #TEST-000000", { licenses: [{ kind: "License" }] }).map((n) => n.number)).toEqual(["TEST-000000"]);
  });

  it("reads the common license-number patterns and nothing else", () => {
    const read = (t: string) => licenseNumbersIn(t).map((n) => n.number);
    expect(read("License #9999999")).toEqual(["9999999"]);
    expect(read("Licence # 21-02214887")).toEqual(["21-02214887"]);
    expect(read("Lic. No. 2102214887")).toEqual(["2102214887"]);
    expect(read("Lic #2102214887")).toEqual(["2102214887"]);
    expect(read("License number 2102214887")).toEqual(["2102214887"]);
    expect(read("Michigan Residential Builder License No: 2102214887")).toEqual(["2102214887"]);
    expect(read("Licensed and insured in Michigan")).toEqual([]);
    expect(read("License: Residential Builder")).toEqual([]);
    expect(read("We publish our license number on every estimate.")).toEqual([]);
  });
});
