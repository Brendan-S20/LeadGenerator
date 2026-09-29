import { describe, expect, it } from "vitest";
import { PACKS, UNIVERSAL_BANNED_COPY } from "@/lib/industry/packs";
import { carriesBannedPhrase, carriesSuperlative, FactCandidate, QA_BANNED_PHRASES } from "./discover";
import { bannedPhrasePattern, runQaGate } from "@/lib/pipeline/qa";
import { BusinessFacts, SitePage } from "./site";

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

/**
 * Compliance merge condition F4 (docs/03 INV-23, review-only residuals,
 * 2026-09-23): the probe strings the compliance officer found passing as
 * services and names, verbatim. Each must be refused as both, and refused by
 * the claim screen itself ("superlative"), not by some incidental layer that a
 * later change could loosen without noticing.
 */
describe("F4: the compliance probe strings are refused as services and as names", () => {
  const PROBES = [
    "Licensed & Insured",
    "Fully Bonded",
    "BBB A+ Rating",
    "Voted Macomb County Favorite",
    "Owens Corning Preferred Contractor",
    "Angi Super Service",
    "Lifetime Warranty",
    "Veteran Owned",
    "Family Owned Since 1972",
  ];
  for (const probe of PROBES) {
    for (const field of ["services", "displayName"]) {
      it(`${field}: "${probe}"`, () => {
        expect(admits(field, probe)).toBe(false);
        expect(reason(field, probe)).toBe("superlative");
      });
    }
  }

  it("each named term is refused on its own, in any case", () => {
    for (const value of [
      "Licensed Electrician",
      "INSURED Roofing",
      "Bonded Locksmith",
      "Preferred Installer",
      "Voted Roofing",
      "Favourite Plumbing",
      "Contest Winner Roofing",
      "BBB Roofing",
      "A+ Plumbing",
      "Warranty Repair",
      "Locally-Owned Heating",
      "Acme Since 1998",
      "Acme since '98",
    ]) {
      expect(reason("services", value), value).toBe("superlative");
      expect(reason("displayName", value), value).toBe("superlative");
    }
  });

  it("F5 patterns leave ordinary trades vocabulary alone", () => {
    for (const value of ["Master Bath Remodel", "Master Suite Additions", "Master Bedroom Closets", "North Star Heating", "Gold Coast Plumbing", "Dealer Prep Detailing"]) {
      expect(admits("services", value), value).toBe(true);
    }
    for (const value of ["North Star Heating", "Gold Coast Plumbing", "Instant Hot Water Co."]) {
      expect(admits("displayName", value), value).toBe(true);
    }
  });

  it("ordinary services and names still pass", () => {
    for (const value of ["Roof Repair", "Gutters & Downspouts", "Water Heater Installation", "Drain Cleaning", "Emergency Tarping", "Panel Upgrades", "Insurance Claim Inspections"]) {
      expect(admits("services", value), value).toBe(true);
    }
    for (const value of ["Kowalski Plumbing & Heating", "Lakeshore Roofing Co.", "Great Lakes Electric", "Aplus Cleaners"]) {
      expect(admits("displayName", value), value).toBe(true);
    }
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

/**
 * Compliance residual F5 (docs/03 INV-23, "F5, open", 2026-09-23): the claim
 * screen still admitted manufacturer programs, license classes, platform
 * badges, star ratings and tenure. The twelve strings verbatim, each refused as
 * a service and as a name by the claim screen itself, plus near variants.
 */
describe("F5: programs, license classes, platform badges, star ratings and tenure are refused", () => {
  const F5_PROBES = [
      "Lic & Ins",
      "Authorized Dealer",
      "Carrier Factory Authorized Dealer",
      "Energy Star Partner",
      "Presidents Club Dealer",
      "Platinum Contractor",
      "Master Plumber",
      "Houzz Pro",
      "5 Star Service",
      "Nextdoor Fave",
      "Est. 1972",
      "Established 1972",
    ];
  for (const probe of F5_PROBES) {
    for (const field of ["services", "displayName"]) {
      it(`${field}: "${probe}"`, () => {
        expect(admits(field, probe)).toBe(false);
        expect(reason(field, probe)).toBe("superlative");
      });
    }
  }

  it("near variants are refused too", () => {
    for (const value of [
      "Lic and Ins",
      "Factory Authorised Installer",
      "ENERGY STAR Heating",
      "President's Club Dealer",
      "Gold Contractor",
      "Diamond Certified Dealer",
      "Master Electrician",
      "Journeyman Plumber",
      "Houzz Roofing",
      "Five Star Plumbing",
      "4.9 Star Roofing",
      "Nextdoor Neighborhood Roofing",
      "Neighborhood Fave",
      "Est 1972 Roofing",
      "Founded 1998",
    ]) {
      expect(reason("services", value), value).toBe("superlative");
      expect(reason("displayName", value), value).toBe("superlative");
    }
  });
});

/**
 * Compliance residual F6 (docs/03 INV-23, "F6, open", 2026-09-28): the F5
 * re-probe's residuals. Every string the paragraph names, verbatim, refused as
 * a service and as a name; the controls it names admitted in both fields.
 */
describe("F6: tenure in words, manufacturer programs, bodies and badges, and script tricks are refused", () => {
  const F6_CLAIMS = [
    // 1. Tenure in words or abbreviation.
    "Estd 1972",
    "Fifty Years",
    "Over Five Decades",
    "Half a Century",
    "Three Generations",
    "Third Generation Roofers",
    // 2. Manufacturer programs outside the twelve.
    "Trane Comfort Specialist",
    "CertainTeed ShingleMaster",
    "CertainTeed SELECT ShingleMaster",
    "Kohler Registered Installer",
    "Generac PowerPRO",
    "American Standard Customer Care Dealer",
    "Carrier Dealer",
    // 3. A certification body and platform badges.
    "NATE Technicians",
    "EPA RRP Firm",
    "BuildZoom",
    "Porch Pro",
  ];
  const F6_SCRIPT = [
    // 4. A full-width "Houzz Pro", and one whose H is U+0397 GREEK CAPITAL LETTER ETA.
    "Ｈｏｕｚｚ Pro",
    "Ηouzz Pro",
  ];
  const CONTROLS = ["Nate's Plumbing", "Porch Repair", "Carrier Furnace Repair", "José's Heating", "Master Plumbing"];

  it("the script probes are what docs/03 describes", () => {
    expect(F6_SCRIPT[0]!.normalize("NFKC")).toBe("Houzz Pro");
    expect(F6_SCRIPT[1]!.codePointAt(0)).toBe(0x397);
    expect(F6_SCRIPT[1]!.normalize("NFKC")).not.toBe("Houzz Pro");
  });

  for (const field of ["services", "displayName"]) {
    for (const probe of F6_CLAIMS) {
      it(`${field}: "${probe}" refuses as superlative`, () => {
        expect(admits(field, probe)).toBe(false);
        expect(reason(field, probe)).toBe("superlative");
      });
    }
    for (const probe of F6_SCRIPT) {
      it(`${field}: ${JSON.stringify(probe)} refuses as charset`, () => {
        expect(admits(field, probe)).toBe(false);
        expect(reason(field, probe)).toBe("charset");
      });
    }
    for (const control of CONTROLS) {
      it(`${field}: control "${control}" is admitted`, () => {
        expect(reason(field, control)).toBeUndefined();
      });
    }
  }

  it("near variants are refused too", () => {
    for (const value of [
      "Est'd 1972",
      "EST'D. 1972",
      "Estd. '72",
      "Twenty-Five Years",
      "Seventy Five Years Roofing",
      "A Dozen Years",
      "One Hundred Years",
      "Ten Yrs",
      "Four Generations Plumbing",
      "Family Roofing for Generations",
      "Decades of Roofing",
      "Half a Century Heating",
      "Lennox Dealer",
      "Rheem Pro",
      "Goodman Dealers",
      "Bryant Factory Dealer",
      "American-Standard Dealer",
      "Owens Corning Preferred Contractor",
      "GAF Certified Contractor",
      "IKO ShieldPRO Contractor",
      "Tamko Pro",
      "Atlas Pro Plus Contractor",
      "James Hardie Elite Contractor",
      "Andersen Certified Installer",
      "Pella Installer",
      "Marvin Specialist",
      "Daikin Comfort Pro",
      "York Dealer",
      "Carrier's Dealer",
      "Kohler Generator Installers",
      "Generac Power Pro",
      "Shingle Master",
      "NATE Certified",
      "EPA Lead-Safe Firm",
      "RRP Firm",
      "Build Zoom",
      "PorchPro",
      "Porch Pros",
    ]) {
      expect(reason("services", value), value).toBe("superlative");
      expect(reason("displayName", value), value).toBe("superlative");
    }
  });

  it("script tricks outside the two probes refuse as charset, accented Latin passes", () => {
    for (const value of [
      "Ｈouzz Roofing", // one full-width letter
      "ﬁne Roofing", // the fi ligature
      "Acсe Roofing", // Cyrillic es
      "Αcme Plumbing", // Greek capital Alpha
      "José's Heating", // decomposed accent, which NFKC composes
    ]) {
      expect(reason("services", value), value).toBe("charset");
      expect(reason("displayName", value), value).toBe("charset");
    }
    for (const value of ["José's Heating", "Müller Plumbing", "Łukasz Electric", "Øster Roofing", "Brønn & Sons"]) {
      expect(reason("services", value), value).toBeUndefined();
      expect(reason("displayName", value), value).toBeUndefined();
    }
  });

  it("a brand before an ordinary service noun, and ordinary words near the new patterns, stay admitted", () => {
    for (const value of [
      "Carrier Furnace Repair",
      "Trane AC Repair",
      "Lennox Furnace Installation",
      "Kohler Faucet Replacement",
      "Generac Generator Service",
      "Andersen Window Replacement",
      "Pella Door Repair",
      "Roof Repair",
      "Porch Repair",
      "Porch Additions",
      "Master Plumbing",
      "Nate's Plumbing",
      "Natural Gas Lines",
      "Century Roofing",
      "Pro Drain Cleaning",
    ]) {
      expect(reason("services", value), value).toBeUndefined();
    }
  });
});

describe("one banned-phrase matcher, shared with the QA gate", () => {
  /** What the QA gate says about a string: does any banned-phrase finding fire on it as a page heading. */
  const gateRefuses = (value: string): boolean => {
    const facts = BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000ad", legalName: "T", displayName: "T" });
    // Every pack, so every pack's own list is in play, the union QA_BANNED_PHRASES is built from.
    return Object.keys(PACKS).some((id) => {
      const page = SitePage.parse({
        path: "/",
        title: "Home page",
        metaDescription: "A plain description of a plain local business, long enough to parse.",
        sections: [{ kind: "hero", heading: value }],
      });
      return runQaGate([page], facts, id as keyof typeof PACKS).findings.some((f) => f.rule === "copy banned-phrase");
    });
  };

  const CORPUS = [
    // Spellings the old ASCII matcher missed and the gate refuses.
    "Top\u2011Notch Roofing",
    "Top Notch Roofing",
    "Top-Notch Roofing",
    "State of the Art Dental",
    "Cures Dental",
    "Unbeatably Priced Tires",
    "We\u2019ll Pay Your Deductible",
    "Fast Friendly Service",
    "Award Winning Kitchens",
    // Words that only contain a phrase, admitted by both.
    "Premiere Flooring",
    "Secure Roofing",
    "Procure Supply",
    "Manicure Studio",
    "Toppernotch Co",
    // Ordinary values, admitted by both.
    "Roof Repair",
    "Drain Cleaning",
    "Dearborn",
  ];

  it("admits and refuses exactly what the gate admits and refuses, on every phrase and the corpus", () => {
    for (const value of [...CORPUS, ...QA_BANNED_PHRASES.map((p) => `Acme ${p} Co`)]) {
      expect(carriesBannedPhrase(value), value).toBe(gateRefuses(value));
    }
  });

  it("is the gate's matcher: each phrase's pattern is bannedPhrasePattern's, not a retyped one", () => {
    for (const phrase of QA_BANNED_PHRASES) {
      const re = bannedPhrasePattern(phrase);
      expect(carriesBannedPhrase(`Acme ${phrase} Co`), phrase).toBe(re.test(`Acme ${phrase} Co`));
    }
  });

  it("refuses the typographic, inflected and apostrophe variants the old matcher admitted", () => {
    for (const value of ["Top\u2011Notch Roofing", "Cures Dental", "Unbeatably Priced Tires", "We\u2019ll Pay Your Deductible"]) {
      expect(carriesSuperlative(value), value).toBe(true);
      expect(admits("services", value), value).toBe(false);
    }
  });

  it("still admits a word that only contains a banned phrase", () => {
    for (const value of ["Premiere Flooring", "Secure Roofing", "Manicure Studio"]) {
      expect(carriesSuperlative(value), value).toBe(false);
      expect(admits("displayName", value), value).toBe(true);
    }
  });
});
