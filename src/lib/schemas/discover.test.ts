import { describe, expect, it } from "vitest";
import { PACKS, UNIVERSAL_BANNED_COPY } from "@/lib/industry/packs";
import { carriesSuperlative, FactCandidate, QA_BANNED_PHRASES } from "./discover";

/**
 * INV-23 by construction. A `FactCandidate` must be structurally incapable of
 * holding prose: a sentence, a clause built around a verb doing rhetorical
 * work, a superlative, or an unverifiable claim.
 */

const provenance = {
  sourceUrl: "https://lakeshore-roofing.test/about",
  crawledAt: "2026-09-23T14:00:00.000Z",
  expiresAt: "2026-12-22T14:00:00.000Z",
  source: "own_site" as const,
  method: "json_ld" as const,
};

function admits(field: string, value: unknown): boolean {
  return FactCandidate.safeParse({ field, value, ...provenance }).success;
}

function reason(field: string, value: unknown): string | undefined {
  const r = FactCandidate.safeParse({ field, value, ...provenance });
  return r.success ? undefined : r.error.issues[0]?.message;
}

describe("the field set is closed", () => {
  it("refuses any field outside the twelve", () => {
    for (const field of ["description", "slogan", "award", "certifications", "yearsInBusiness", "about", "differentiators", "reviews"]) {
      expect(admits(field, "anything"), field).toBe(false);
    }
  });

  it("refuses an extra key on a candidate, so no snippet or context can ride along", () => {
    const r = FactCandidate.safeParse({ field: "phone", value: "5865550142", ...provenance, context: "Call us today at 586-555-0142!" });
    expect(r.success).toBe(false);
  });

  it("refuses any source but own_site", () => {
    for (const source of ["google_places", "places", "registry", "operator", "lead_row"]) {
      expect(FactCandidate.safeParse({ field: "phone", value: "5865550142", ...provenance, source }).success, source).toBe(false);
    }
  });

  it("refuses a model as an extraction method", () => {
    expect(FactCandidate.safeParse({ field: "phone", value: "5865550142", ...provenance, method: "model" }).success).toBe(false);
  });
});

describe("a clause built around a verb doing rhetorical work is never admitted", () => {
  const prose = [
    "Michigan's most trusted roofer since 1998",
    "We are proud to serve Macomb County",
    "Serving families since 1987",
    "You can count on us",
    "Our team goes the extra mile",
    "Roofing that protects your family",
    "Honest work. Fair prices.",
    "Call today for a free estimate!",
    "Is your roof leaking?",
    "Quality you can trust",
    "We treat you like family",
    "Family owned and operated for three generations of homeowners",
  ];
  for (const field of ["displayName", "services", "serviceArea"]) {
    for (const value of prose) {
      it(`${field}: "${value}"`, () => {
        expect(admits(field, value)).toBe(false);
      });
    }
  }

  it("caps a service at a short noun phrase", () => {
    expect(admits("services", "Roof Repair")).toBe(true);
    expect(admits("services", "Asphalt Shingle Roof Replacement And Repair Work Done")).toBe(false);
    expect(reason("services", "x".repeat(49))).toBe("too_long");
  });
});

describe("superlatives, imported from the QA gate's own list", () => {
  it("the list is the QA gate's list, not a retyped copy", () => {
    for (const phrase of UNIVERSAL_BANNED_COPY) expect(QA_BANNED_PHRASES).toContain(phrase.toLowerCase());
    for (const pack of Object.values(PACKS)) {
      for (const phrase of pack.bannedCopy) expect(QA_BANNED_PHRASES).toContain(phrase.toLowerCase());
    }
  });

  it("every phrase on the QA list is refused inside a crawled value", () => {
    for (const phrase of QA_BANNED_PHRASES) {
      expect(carriesSuperlative(`Acme ${phrase} Co`), phrase).toBe(true);
      expect(admits("services", `Acme ${phrase}`), phrase).toBe(false);
      expect(admits("displayName", `Acme ${phrase}`), phrase).toBe(false);
    }
  });

  it("INV-23's named ranking and claim terms are refused", () => {
    for (const value of [
      "Best Roofing",
      "Number One Plumbing",
      "#1 Roofer",
      "Top-Rated Heating",
      "Most Trusted Roofing",
      "Award Winning Roofs",
      "GAF Certified Installation",
      "30 Years Experience",
      "Guaranteed Repair",
      "Detroit's Leading Roofer",
    ]) {
      expect(reason("services", value), value).toBe("superlative");
    }
  });

  it("does not trip on a word that merely contains a banned one", () => {
    // "cure" is on the dental pack's list; "Secure" is not a cure claim.
    expect(admits("services", "Secure Mailbox Installation")).toBe(true);
  });
});

describe("per-field validators", () => {
  it("displayName: a name, not a slogan", () => {
    expect(admits("displayName", "Vandenberg Roofing & Exteriors, LLC")).toBe(true);
    expect(admits("displayName", "Lakeshore Roofing Co.")).toBe(true);
    expect(admits("displayName", "A.B.C. Heating")).toBe(true);
    expect(admits("displayName", "Lakeshore Roofing. Since 1987.")).toBe(false);
    expect(admits("displayName", "Lakeshore Roofing: Fair Prices")).toBe(false);
  });

  it("phone: ten NANP digits only", () => {
    expect(admits("phone", "5865550142")).toBe(true);
    expect(admits("phone", "(586) 555-0142")).toBe(false);
    expect(admits("phone", "15865550142")).toBe(false);
    expect(admits("phone", "0865550142")).toBe(false);
    expect(admits("phone", 5865550142)).toBe(false);
  });

  it("foundedYear: an integer year, never a years-in-business figure", () => {
    expect(admits("foundedYear", 1987)).toBe(true);
    expect(admits("foundedYear", "1987")).toBe(false);
    expect(admits("foundedYear", 30)).toBe(false);
    expect(admits("foundedYear", 2999)).toBe(false);
  });

  it("address parts", () => {
    expect(admits("street", "31200 Harper Ave")).toBe(true);
    expect(admits("street", "32000 E 14 Mile Rd, Suite 200")).toBe(true);
    expect(admits("street", "Harper Avenue near the lake")).toBe(false);
    expect(admits("city", "St. Clair Shores")).toBe(true);
    expect(admits("city", "Warren 48092")).toBe(false);
    expect(admits("region", "MI")).toBe(true);
    expect(admits("region", "Michigan")).toBe(false);
    expect(admits("postalCode", "48082")).toBe(true);
    expect(admits("postalCode", "48082-1234")).toBe(true);
    expect(admits("postalCode", "4808")).toBe(false);
  });

  it("email: an address, lowercased", () => {
    expect(admits("email", "office@lakeshore-roofing.test")).toBe(true);
    expect(admits("email", "Office@Lakeshore-Roofing.test")).toBe(false);
    expect(admits("email", "email us at office@x.test")).toBe(false);
  });

  it("hours: a structured object with no free-text member", () => {
    expect(admits("hours", { days: ["mon", "tue"], opens: "07:00", closes: "17:00" })).toBe(true);
    expect(admits("hours", { days: ["mon"], opens: "7am", closes: "5pm" })).toBe(false);
    expect(admits("hours", { days: ["mon"], opens: "07:00", closes: "17:00", note: "Open late for emergencies" })).toBe(false);
    expect(admits("hours", "Monday to Friday, 7 to 5")).toBe(false);
    expect(admits("hours", { days: ["mon", "mon"], opens: "07:00", closes: "17:00" })).toBe(false);
  });

  it("licenseNumbers: letters, digits and hyphens with at least four digits", () => {
    expect(admits("licenseNumbers", "2102198765")).toBe(true);
    expect(admits("licenseNumbers", "MP-8110987")).toBe(true);
    expect(admits("licenseNumbers", "PENDING")).toBe(false);
    expect(admits("licenseNumbers", "licensed and insured")).toBe(false);
  });

  it("serviceArea: a place name", () => {
    expect(admits("serviceArea", "Clinton Township")).toBe(true);
    expect(admits("serviceArea", "All of Metro Detroit and beyond!")).toBe(false);
  });

  it("sourceUrl must be http or https", () => {
    expect(FactCandidate.safeParse({ field: "phone", value: "5865550142", ...provenance, sourceUrl: "file:///etc/passwd" }).success).toBe(false);
  });
});
