import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { BusinessLocation } from "./index";
import {
  addressLine,
  homeLocationsList,
  locationJsonLd,
  locationPageBody,
  mapLink,
  openingHoursSpecification,
  organizationJsonLd,
} from "./render";

const SITE = "https://ridgeline.example";
const NAME = "Ridgeline Plumbing";
const facts = BusinessFacts.parse({
  tenantId: "33333333-3333-4333-8333-333333333333",
  legalName: "Ridgeline Plumbing LLC",
  displayName: NAME,
  services: [{ name: "Plumbing repair" }],
});

const base = {
  tenantId: facts.tenantId,
  displayName: NAME,
  region: "MI",
  status: "confirmed",
  confirmedBy: "owner@example.com",
  confirmedAt: "2026-11-01T12:00:00Z",
};
const store = BusinessLocation.parse({
  ...base,
  id: "a",
  position: 1,
  slug: "lansing",
  city: "Lansing",
  serviceAreaOnly: false,
  street: "100 Main St",
  postalCode: "48933",
  phone: "(517) 555-0101",
  hours: { tue: "8:00-17:00", mon: "7:30-12:00, 13:00-17:00", sun: "closed" },
  serviceArea: ["Lansing", "Okemos"],
  services: ["Drain cleaning"],
});
const sab = BusinessLocation.parse({
  ...base,
  id: "b",
  position: 2,
  slug: "flint",
  city: "Flint",
  serviceAreaOnly: true,
  phone: "(810) 555-0102",
  serviceArea: ["Flint", "Burton"],
});

describe("location schema (issue #71)", () => {
  it("each location page is a trade-subtype LocalBusiness with its own @id, address, phone, hours and parent", () => {
    const json = locationJsonLd(store, facts, "trades_emergency", SITE);
    expect(json).toMatchObject({
      "@type": "Plumber",
      "@id": `${SITE}/locations/lansing#business`,
      name: NAME,
      url: `${SITE}/locations/lansing`,
      telephone: "(517) 555-0101",
      parentOrganization: { "@id": `${SITE}/#organization` },
      address: { "@type": "PostalAddress", streetAddress: "100 Main St", addressLocality: "Lansing", addressRegion: "MI", postalCode: "48933", addressCountry: "US" },
    });
    expect(json.openingHoursSpecification).toEqual([
      { "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens: "07:30", closes: "12:00" },
      { "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens: "13:00", closes: "17:00" },
      { "@type": "OpeningHoursSpecification", dayOfWeek: "Tuesday", opens: "08:00", closes: "17:00" },
    ]);
  });

  it("a service-area location carries areaServed and no address", () => {
    const json = locationJsonLd(sab, facts, "trades_emergency", SITE);
    expect(json.address).toBeUndefined();
    expect(json.areaServed).toEqual([
      { "@type": "Place", name: "Flint" },
      { "@type": "Place", name: "Burton" },
    ]);
    expect(json.openingHoursSpecification).toBeUndefined();
  });

  it("the subtype is the backed one: an unbacked trade falls back to the pack's category", () => {
    const lawn = { ...facts, services: [{ name: "Lawn care" }] };
    expect(locationJsonLd(store, lawn, "trades_emergency", SITE)["@type"]).toBe("HomeAndConstructionBusiness");
  });

  it("home carries an Organization whose subOrganization list points at each location @id", () => {
    const org = organizationJsonLd(facts, [store, sab], SITE);
    expect(org).toMatchObject({ "@type": "Organization", "@id": `${SITE}/#organization`, name: NAME });
    expect((org.subOrganization as Array<{ "@id": string }>).map((s) => s["@id"])).toEqual([
      `${SITE}/locations/lansing#business`,
      `${SITE}/locations/flint#business`,
    ]);
  });

  it("hours in a shape we cannot read stay off the markup", () => {
    expect(openingHoursSpecification({ mon: "by appointment", xyz: "8:00-17:00" })).toEqual([]);
  });
});

describe("location page markup", () => {
  it("shows NAP, a map link, hours, towns and services, escaped", () => {
    const html = locationPageBody({ ...store, services: ["Drain <cleaning>"] });
    expect(html).toContain("100 Main St, Lansing, MI 48933");
    expect(html).toContain('href="tel:5175550101"');
    expect(html).toContain("https://www.google.com/maps/search/?api=1&amp;query=100%20Main%20St%2C%20Lansing%2C%20MI%2048933");
    expect(html).toContain("<th scope=\"row\">Monday</th>");
    expect(html).toContain("Okemos");
    expect(html).toContain("Drain &lt;cleaning&gt;");
    expect(html).not.toContain("<cleaning>");
    for (const code of [0x2013, 0x2014]) expect(html).not.toContain(String.fromCharCode(code));
  });

  it("a service-area location shows its town and state, no street and no map link", () => {
    expect(addressLine(sab)).toBe("Flint, MI");
    expect(mapLink(sab)).toBeNull();
    const html = locationPageBody(sab);
    expect(html).not.toContain("Get directions");
    expect(html).toContain("This location has no storefront.");
  });

  it("the home list shows every location with its NAP, and nothing for one location", () => {
    const html = homeLocationsList([store, sab]);
    expect(html).toContain('href="/locations/lansing"');
    expect(html).toContain('href="/locations/flint"');
    expect(html).toContain("(810) 555-0102");
    expect(homeLocationsList([store])).toBe("");
  });
});
