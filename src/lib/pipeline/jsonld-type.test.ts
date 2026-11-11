import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts } from "@/lib/schemas/site";
import { loadFixture } from "@/lib/providers/models/fake";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { localBusinessType } from "@/lib/seo";
import { localBusinessJsonLd, schemaOrgBusinessType } from "./dress";

/**
 * The JSON-LD `@type`. docs/08 section 3 [G] asks for the correct LocalBusiness
 * subtype; INV-9 forbids one the confirmed record does not back.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const SITE = "https://example.customerready.app";
const fixture = (name: string) => BusinessFacts.parse(loadFixture(join(FIXTURES, name), "facts.json"));
const withPrimary = (name?: string) =>
  BusinessFacts.parse({ ...fixture("vandenberg-roofing"), services: name === undefined ? [] : [{ name }, { name: "Gutters" }] });

/**
 * Every type below, with its superclass chain to LocalBusiness, read from the
 * schema.org current vocabulary (schemaorg-current-https.jsonld) on 2026-09-28.
 * MedicalBusiness sits in the health-lifesci section; the rest are core.
 */
const SCHEMA_ORG_LOCAL_BUSINESS: Record<string, string> = {
  LocalBusiness: "Organization, Place",
  HomeAndConstructionBusiness: "LocalBusiness",
  Plumber: "HomeAndConstructionBusiness",
  Electrician: "HomeAndConstructionBusiness",
  HVACBusiness: "HomeAndConstructionBusiness",
  RoofingContractor: "HomeAndConstructionBusiness",
  Store: "LocalBusiness",
  AutoRepair: "AutomotiveBusiness",
  ProfessionalService: "LocalBusiness",
  LegalService: "LocalBusiness",
  MedicalBusiness: "LocalBusiness",
  Dentist: "LocalBusiness, MedicalBusiness, MedicalOrganization",
};

/** One service name per branch of `localBusinessType`, plus none. */
const PROBES = [undefined, "Plumbing", "Electrical", "HVAC", "Roofing", "Dental", "Law", "Something else"];

describe("the JSON-LD @type is a valid schema.org LocalBusiness type", () => {
  it("covers every value localBusinessType can return, in every pack", () => {
    for (const pack of PACK_IDS) for (const s of PROBES) expect(Object.keys(SCHEMA_ORG_LOCAL_BUSINESS)).toContain(localBusinessType(pack, s));
  });

  it("covers every value schemaOrgBusinessType can return", () => {
    for (const pack of PACK_IDS) for (const s of PROBES) expect(Object.keys(SCHEMA_ORG_LOCAL_BUSINESS)).toContain(schemaOrgBusinessType(withPrimary(s), pack));
  });
});

describe("INV-9: a subtype only when business_facts names the trade", () => {
  it.each<[PackId, string, string]>([
    ["trades_replacement", "Roof replacement", "RoofingContractor"],
    ["trades_emergency", "Drain cleaning and plumbing", "Plumber"],
    ["trades_emergency", "Electrical work", "Electrician"],
    ["trades_emergency", "Furnace repair", "HVACBusiness"],
    ["medical_dental", "Dental cleanings", "Dentist"],
    ["professional_b2b", "Estate planning law", "LegalService"],
    ["auto_marine", "Brake repair", "AutoRepair"],
    ["auto_marine", "Independent auto repair", "AutoRepair"],
  ])("backs %s %j as %s", (pack, service, expected) => {
    expect(schemaOrgBusinessType(withPrimary(service), pack)).toBe(expected);
  });

  it.each<[PackId, string, string, string]>([
    // The pack default names a trade the business does not list.
    ["trades_replacement", "Siding replacement", "RoofingContractor", "HomeAndConstructionBusiness"],
    ["trades_replacement", "Window installation", "RoofingContractor", "HomeAndConstructionBusiness"],
    ["auto_marine", "Marine engine repair", "AutoRepair", "LocalBusiness"],
    // Words the old substring pick misread.
    ["trades_replacement", "Basement waterproofing", "RoofingContractor", "HomeAndConstructionBusiness"],
    ["trades_emergency", "Residential drain service", "HomeAndConstructionBusiness", "HomeAndConstructionBusiness"],
    ["medical_dental", "Accident injury care", "MedicalBusiness", "MedicalBusiness"],
    ["medical_dental", "Orthodontics", "MedicalBusiness", "MedicalBusiness"],
    ["professional_b2b", "Flawless bookkeeping", "ProfessionalService", "ProfessionalService"],
    ["showroom_retail", "Lawn and garden equipment", "Store", "Store"],
    // A real word, the wrong pack.
    ["auto_marine", "Electrical system diagnostics", "Electrician", "LocalBusiness"],
    ["trades_emergency", "Electric water heater replacement", "HomeAndConstructionBusiness", "HomeAndConstructionBusiness"],
  ])("refuses %s %j: localBusinessType says %s, the page says %s", (pack, service, raw, expected) => {
    expect(localBusinessType(pack, service)).toBe(raw);
    expect(schemaOrgBusinessType(withPrimary(service), pack)).toBe(expected);
  });

  it("with no confirmed service, every pack asserts only its category", () => {
    const got = Object.fromEntries(PACK_IDS.map((p) => [p, schemaOrgBusinessType(withPrimary(undefined), p)]));
    expect(got).toEqual({
      trades_emergency: "HomeAndConstructionBusiness",
      trades_replacement: "HomeAndConstructionBusiness",
      showroom_retail: "Store",
      auto_marine: "LocalBusiness",
      professional_b2b: "ProfessionalService",
      medical_dental: "MedicalBusiness",
      apparel_print: "Store",
    });
  });

  it("reads the primary service only, so a later service cannot promote the type", () => {
    const f = BusinessFacts.parse({ ...fixture("vandenberg-roofing"), services: [{ name: "Siding" }, { name: "Roof repair" }] });
    expect(schemaOrgBusinessType(f, "trades_replacement")).toBe("HomeAndConstructionBusiness");
  });
});

describe("localBusinessJsonLd", () => {
  it("is unchanged without a pack: plain LocalBusiness", () => {
    expect(localBusinessJsonLd(fixture("vandenberg-roofing"), SITE)["@type"]).toBe("LocalBusiness");
  });

  it("with a pack, changes the @type and nothing else", () => {
    for (const [name, pack, type] of [
      ["vandenberg-roofing", "trades_replacement", "RoofingContractor"],
      ["bare-listing", "trades_emergency", "Electrician"],
    ] as const) {
      const f = fixture(name);
      const typed = localBusinessJsonLd(f, SITE, pack);
      expect(typed["@type"]).toBe(type);
      expect({ ...typed, "@type": "LocalBusiness" }).toEqual(localBusinessJsonLd(f, SITE));
    }
  });
});
