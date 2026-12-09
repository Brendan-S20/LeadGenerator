import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { distinctPlaces } from "@/lib/geo/us-states";
import { localBusinessJsonLd } from "@/lib/pipeline/dress";
import { renderSite } from "./html";

/**
 * Issue #540: brendan-test-roofing listed "Saginaw" twice in its service area
 * route, its footer and its JSON-LD, because the stored fact held it twice.
 * Each place is drawn once; the stored facts are not changed.
 */

const facts = BusinessFacts.parse({
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Saginaw Test Roofing LLC",
  displayName: "Saginaw Test Roofing",
  phone: "(989) 555-0100",
  city: "Saginaw",
  region: "MI",
  serviceArea: ["Saginaw", "Saginaw", " saginaw ", "Midland", "", "Frankenmuth", "Saginaw, TX"],
  services: [{ name: "Roof replacement" }],
});

function contactPage(): string {
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "ironwood",
    pack: "trades_replacement",
    pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "service_area"] }],
  });
  const page = SitePage.parse({
    path: "/",
    title: "Roofing in Saginaw",
    metaDescription: "Roof replacement and repair in Saginaw, Michigan, from a small local crew.",
    sections: [
      { kind: "hero", heading: "Roofing" },
      { kind: "service_area", heading: "Service area" },
    ],
  });
  return renderSite({ facts, plan, pages: [page], activePath: "/", siteUrl: "https://saginaw-test.customerready.app", previewBanner: true });
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("a town stored twice is listed once (#540)", () => {
  it("keeps the first spelling, drops blanks and case-blind repeats, keeps a town in another state", () => {
    expect(distinctPlaces(facts.serviceArea)).toEqual(["Saginaw", "Midland", "Frankenmuth", "Saginaw, TX"]);
  });

  it("draws each town once in the route and the footer", () => {
    const html = contactPage();
    const body = html.slice(html.indexOf("<body"));
    expect(count(body, '<span class="town">Saginaw</span>')).toBe(1);
    expect(body).toContain("<strong>Service area</strong>");
    expect(body).not.toMatch(/Saginaw, Saginaw/);
  });

  it("lists each town once in the JSON-LD areaServed", () => {
    const json = localBusinessJsonLd(facts, "https://saginaw-test.customerready.app", "trades_replacement") as { areaServed: Array<{ name: string }> };
    expect(json.areaServed.map((p) => p.name)).toEqual(["Saginaw", "Midland", "Frankenmuth", "Saginaw, TX"]);
  });

  it("leaves the stored facts as they were", () => {
    contactPage();
    expect(facts.serviceArea).toHaveLength(7);
  });
});
