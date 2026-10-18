import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts } from "./site";
import {
  SAMPLE_LABEL,
  SAMPLE_REFUSED_PATHS,
  SampleBusinessFacts,
  SampleRecordRefusal,
  isSampleRecord,
  refuseSample,
  sampleFactViolations,
  streetAddressIn,
} from "./sample";

/**
 * SG1 and SG3 of the sample ruling. docs/03 INV-10, ruling 2026-09-29 (sprint kk).
 */

const base = (): BusinessFacts =>
  BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-000000000199",
    sample: true,
    legalName: "Testbrook Roofing",
    displayName: "Testbrook Roofing",
    phone: "(248) 555-0199",
    email: "office@example.com",
    city: "Clawson",
    licenses: [{ kind: "Michigan Residential Builder", number: "SAMPLE-0199" }],
  });

const fields = (facts: BusinessFacts) => sampleFactViolations(facts).map((v) => v.field);

describe("SG1: the sample flag and the refusal every money and mail path calls", () => {
  it("parses on BusinessFacts and survives the parse", () => {
    expect(base().sample).toBe(true);
    expect(isSampleRecord(base())).toBe(true);
  });

  it("is absent on a real record, so a real record's parse and prompts are unchanged", () => {
    const vandenberg = BusinessFacts.parse(
      JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")),
    );
    expect("sample" in vandenberg).toBe(false);
    expect(JSON.stringify(vandenberg)).not.toContain('"sample"');
    expect(isSampleRecord(vandenberg)).toBe(false);
    expect(() => refuseSample(vandenberg, "claim")).not.toThrow();
  });

  it.each(SAMPLE_REFUSED_PATHS)("refuses a sample on the %s path, naming the path", (path) => {
    let thrown: unknown;
    try {
      refuseSample(base(), path);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(SampleRecordRefusal);
    expect((thrown as SampleRecordRefusal).path).toBe(path);
    expect((thrown as Error).message).toContain(path);
  });

  it("passes a record with the flag false, or no record at all", () => {
    expect(() => refuseSample({ ...base(), sample: false }, "checkout")).not.toThrow();
    expect(() => refuseSample(undefined, "outbound")).not.toThrow();
    expect(() => refuseSample(null, "outbound")).not.toThrow();
  });

  it("names every path the ruling names", () => {
    for (const p of ["claim", "checkout", "billing", "publish", "photo_link", "transactional_email", "outbound"]) {
      expect(SAMPLE_REFUSED_PATHS).toContain(p);
    }
  });

  it("carries the SG4(a) sentence verbatim", () => {
    expect(SAMPLE_LABEL).toBe("Sample site. The business and everything about it are made up.");
  });
});

describe("SG3: contact and credential values are fictional by construction", () => {
  it("passes a clean sample", () => {
    expect(sampleFactViolations(base())).toEqual([]);
    expect(SampleBusinessFacts.safeParse(base()).success).toBe(true);
  });

  it("refuses a record without the flag", () => {
    const { sample: _drop, ...rest } = base();
    expect(fields(BusinessFacts.parse(rest))).toContain("sample");
  });

  it.each([
    ["(248) 555-0200", "outside the block"],
    ["(248) 555-0099", "below the block"],
    ["(248) 884-0142", "a working exchange"],
    ["(212) 555-0242", "outside the block, in another state"],
    ["(911) 555-0142", "an N11 service code"],
    ["(148) 555-0142", "an area code cannot start with 1"],
    ["248-555-0142", "not the (NPA) form"],
  ])("refuses the phone %s (%s)", (phone) => {
    expect(fields({ ...base(), phone })).toContain("phone");
  });

  it("says what to use when the phone is refused", () => {
    const violations = sampleFactViolations(BusinessFacts.parse({ ...base(), phone: "(212) 555-0242" }));
    expect(violations.find((v) => v.field === "phone")?.detail).toBe("Use a 555-01xx number so it cannot reach a real person.");
  });

  it.each(["(918) 555-0142", "(212) 555-0100", "(415) 555-0199", "(713) 555-0150"])("accepts %s, any US area code (issue #35)", (phone) => {
    expect(fields({ ...base(), phone })).not.toContain("phone");
  });

  it("requires a phone, so the page shows a number that rings nobody", () => {
    const { phone: _drop, ...rest } = base();
    expect(fields(BusinessFacts.parse(rest))).toContain("phone");
  });

  it.each(["(313) 555-0100", "(586) 555-0133", "(734) 555-0175", "(947) 555-0101", "(248) 555-0199"])("accepts %s", (phone) => {
    expect(fields({ ...base(), phone })).not.toContain("phone");
  });

  it.each(["office@gmail.com", "office@example.com.evil.net", "office@notexample.com", "office@example.co"])(
    "refuses the email %s",
    (email) => {
      expect(fields({ ...base(), email })).toContain("email");
    },
  );

  it.each(["a@example.com", "a@example.net", "a@example.org", "a@shop.example"])("accepts the email %s", (email) => {
    expect(fields({ ...base(), email })).not.toContain("email");
  });

  it.each(["2102214887", "SAMPLE-", "SAMPLE-12A", "sample-0114", "2101-SAMPLE-1", "SAMPLE-1234567"])("refuses the licence %s", (number) => {
    expect(fields({ ...base(), licenses: [{ kind: "Michigan Residential Builder", number }] })).toContain("licenses[0].number");
  });

  it("allows a licence line with no number, or no licence line", () => {
    expect(fields({ ...base(), licenses: [{ kind: "Michigan Residential Builder" }] })).toEqual([]);
    expect(fields({ ...base(), licenses: [] })).toEqual([]);
  });

  it("refuses a street line: a sample names its town and no street", () => {
    expect(fields({ ...base(), street: "1180 Harlow Lane" })).toContain("street");
    expect(fields({ ...base(), street: "Unit 4" })).toContain("street");
    expect(fields({ ...base(), street: "  " })).not.toContain("street");
    expect(SampleBusinessFacts.safeParse({ ...base(), street: "1180 Harlow Lane" }).success).toBe(false);
  });

  it.each([
    ["description", "Find us at 1180 Harlow Lane in Clawson."],
    ["description", "Shop at 7720 W. Fenmore Ave. in Dearborn."],
    ["description", "Just off 12 Mile Rd, next to the hardware store."],
    ["responsePromise", "The yard is on Woodward Avenue."],
    ["warranty", "Drop-off at 412-B Main Street."],
  ])("refuses a street address in prose (%s: %s)", (field, value) => {
    expect(fields({ ...base(), [field]: value } as BusinessFacts)).toContain("text");
  });

  it.each([
    "Road test, scan and a look underneath.",
    "Serving Roseville, St. Clair Shores and Warren.",
    "Ask Dr. Patel about the schedule.",
    "The Testbrook Way: we go up on the roof first.",
    "640 roofs since 2009, 8 years of warranty.",
    "Free parking in our own lot behind the building.",
  ])("does not read ordinary copy as a street: %s", (text) => {
    expect(streetAddressIn(text)).toBeNull();
    expect(fields({ ...base(), description: text })).toEqual([]);
  });

  it("refuses any certification, real or invented", () => {
    expect(fields({ ...base(), certifications: ["GAF Master Elite"] })).toContain("certifications");
    expect(fields({ ...base(), certifications: ["Kettlebrook Certified Installer"] })).toContain("certifications");
  });

  it("refuses an insurer, free-text financing and a person's credential line", () => {
    expect(fields({ ...base(), insuranceAccepted: ["Any Plan"] })).toContain("insuranceAccepted");
    expect(fields({ ...base(), financing: "0% for 12 months" })).toContain("financing");
    expect(fields({ ...base(), people: [{ name: "Pat Doe", credential: "Master electrician" }] })).toContain("people[0].credential");
  });

  it.each([
    ["description", "A certified installer since 2009."],
    ["description", "Award-winning roofs."],
    ["warranty", "Licensed and bonded, 8 years."],
    ["responsePromise", "Member of the builders association."],
  ])("refuses a credential word in prose (%s)", (field, value) => {
    expect(fields({ ...base(), [field]: value } as BusinessFacts)).toContain("text");
  });

  it("does not read a field name as a credential", () => {
    // `certifications` is a key on every record; only values are read.
    expect(fields(base())).not.toContain("text");
  });

  it("allows only the sample's own house lines as brands", () => {
    expect(fields({ ...base(), brands: ["Testbrook Shop Line: oak"] })).toEqual([]);
    expect(fields({ ...base(), brands: ["Owens Corning"] })).toContain("brands[0]");
    expect(fields({ ...base(), brands: ["Shop Line by Testbrook"] })).toContain("brands[0]");
  });

  it("SampleBusinessFacts names the failing field", () => {
    const result = SampleBusinessFacts.safeParse({ ...base(), phone: "(313) 884-0142" });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join("."))).toContain("phone");
  });
});
