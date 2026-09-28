import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { breadcrumbJsonLd, localBusinessType } from "./index";
import { publishedSeoFindings } from "./published";

const SITE = "https://www.acmeroofing.com";

function page(path: string, opts: { title?: string; canonical?: string; types?: unknown[]; robots?: boolean; description?: string } = {}) {
  const ld = (opts.types ?? [{ "@context": "https://schema.org", "@type": "RoofingContractor", name: "Acme" }])
    .map((j) => `<script type="application/ld+json">${JSON.stringify(j)}</script>`)
    .join("");
  return {
    path,
    html: `<!doctype html><html><head><title>${opts.title ?? `Acme ${path}`}</title>
<meta name="description" content="${opts.description ?? `About ${path}`}">
<link rel="canonical" href="${opts.canonical ?? SITE + (path === "/" ? "" : path)}">
${opts.robots ? '<meta name="robots" content="noindex, nofollow">' : ""}${ld}</head><body><h1>x</h1></body></html>`,
  };
}

const facts = (service: string) =>
  BusinessFacts.parse({ tenantId: "33333333-3333-4333-8333-333333333333", legalName: "Acme", displayName: "Acme", services: [{ name: service }] });
const ctx = { siteUrl: SITE, facts: facts("Roof repair"), packId: "trades_replacement" as const };
const crumb = (path: string) => breadcrumbJsonLd({ path }, SITE, "Acme");

describe("publishedSeoFindings", () => {
  it("passes a clean site: subtype everywhere, breadcrumbs on interior pages, own-host canonicals", () => {
    const pages = [
      page("/"),
      page("/roof-repair", { types: [{ "@type": "RoofingContractor" }, crumb("/roof-repair")] }),
    ];
    expect(publishedSeoFindings(pages, ctx)).toEqual([]);
  });

  it("flags the generic LocalBusiness type that ships today", () => {
    const f = publishedSeoFindings([page("/", { types: [{ "@type": "LocalBusiness" }] })], ctx);
    expect(f.map((x) => x.rule)).toEqual(["localbusiness-subtype"]);
  });

  it("flags a missing BreadcrumbList on an interior page only", () => {
    const f = publishedSeoFindings([page("/"), page("/about")], ctx);
    expect(f.map((x) => `${x.rule} ${x.where}`)).toEqual(["breadcrumb-missing /about"]);
  });

  it("flags a canonical on the preview host and a surviving noindex", () => {
    const f = publishedSeoFindings([page("/", { canonical: "https://acme.customerready.app", robots: true })], ctx);
    expect(f.map((x) => x.rule).sort()).toEqual(["canonical-host", "noindex"]);
  });

  it("flags dead schema types and duplicated titles and descriptions", () => {
    const f = publishedSeoFindings(
      [
        page("/", { title: "Acme", description: "Same", types: [{ "@type": "RoofingContractor" }, { "@type": "FAQPage" }] }),
        page("/a", { title: "Acme", description: "Same", types: [{ "@type": "RoofingContractor" }, crumb("/a")] }),
      ],
      ctx,
    );
    expect(f.map((x) => x.rule).sort()).toEqual(["dead-schema", "description-duplicate", "title-duplicate"]);
  });
});

describe("the expected type is pipeline's guarded pick", () => {
  it("does not demand a trade subtype the confirmed service does not name", () => {
    /* localBusinessType's pack default for trades_replacement is RoofingContractor;
       schemaOrgBusinessType refuses it without roofing evidence. */
    const waterproofer = { ...ctx, facts: facts("Basement waterproofing") };
    expect(localBusinessType("trades_replacement", "Basement waterproofing")).toBe("RoofingContractor");
    const asRoofer = publishedSeoFindings([page("/")], waterproofer);
    expect(asRoofer.map((x) => x.detail)).toEqual([
      "JSON-LD types [RoofingContractor] do not include the tenant's subtype HomeAndConstructionBusiness.",
    ]);
    expect(publishedSeoFindings([page("/", { types: [{ "@type": "HomeAndConstructionBusiness" }] })], waterproofer)).toEqual([]);
  });
});

describe("breadcrumbJsonLd", () => {
  it("names crumbs from the nav label when given, and from the path otherwise", () => {
    const labelled = breadcrumbJsonLd({ path: "/roof-repair" }, SITE, "Acme", (p) => (p === "/roof-repair" ? "Roof Repair" : undefined));
    expect(labelled.itemListElement.map((i) => i.name)).toEqual(["Acme", "Roof Repair"]);
    expect(labelled.itemListElement[1]?.item).toBe(`${SITE}/roof-repair`);
    expect(breadcrumbJsonLd({ path: "/roof-repair" }, SITE, "Acme").itemListElement[1]?.name).toBe("roof repair");
  });
});

describe("breadcrumbJsonLd emits crumbs only for real pages", () => {
  const pages: Record<string, string> = { "/services": "Services", "/services/roof-repair": "Roof Repair" };
  const labelOf = (p: string) => pages[p];
  const trail = (path: string, lookup?: (p: string) => string | undefined) =>
    breadcrumbJsonLd({ path }, SITE, "Acme", lookup).itemListElement.map((i) => `${i.position} ${i.name} ${i.item}`);

  it("keeps a middle crumb that is a page, with its label", () => {
    expect(trail("/services/roof-repair", labelOf)).toEqual([
      `1 Acme ${SITE}`,
      `2 Services ${SITE}/services`,
      `3 Roof Repair ${SITE}/services/roof-repair`,
    ]);
  });

  it("skips a middle path that is not a page and renumbers the trail", () => {
    expect(trail("/a/roof-repair", (p) => (p === "/a/roof-repair" ? "Roof Repair" : undefined))).toEqual([
      `1 Acme ${SITE}`,
      `2 Roof Repair ${SITE}/a/roof-repair`,
    ]);
  });

  it("without a lookup, lists only the root and the page itself", () => {
    expect(trail("/a/b-c")).toEqual([`1 Acme ${SITE}`, `2 b c ${SITE}/a/b-c`]);
  });

  it("the page itself is kept even when the lookup has no label for it", () => {
    expect(trail("/roof-repair", () => undefined)).toEqual([`1 Acme ${SITE}`, `2 roof repair ${SITE}/roof-repair`]);
  });

  it("the home page is the root alone", () => {
    expect(trail("/", labelOf)).toEqual([`1 Acme ${SITE}`]);
  });
});

describe("localBusinessType matches whole words only", () => {
  it.each([
    ["Lawn care", "trades_emergency", "HomeAndConstructionBusiness"],
    ["Flawless drywall", "trades_emergency", "HomeAndConstructionBusiness"],
    ["Residential siding", "trades_emergency", "HomeAndConstructionBusiness"],
    ["Independent auto repair", "auto_marine", "AutoRepair"],
    ["Accident repair", "auto_marine", "AutoRepair"],
    ["Basement waterproofing", "trades_emergency", "HomeAndConstructionBusiness"],
    ["Electric vehicle chargers", "trades_emergency", "HomeAndConstructionBusiness"],
  ] as const)("%s in %s is not read as a trade it does not name", (service, pack, type) => {
    expect(localBusinessType(pack, service)).toBe(type);
  });

  it.each([
    ["Drain cleaning and plumbing", "Plumber"],
    ["Plumber on call", "Plumber"],
    ["Electrical panels", "Electrician"],
    ["Furnace repair", "HVACBusiness"],
    ["HVAC", "HVACBusiness"],
    ["Roof replacement", "RoofingContractor"],
    ["Flat roofs", "RoofingContractor"],
    ["Dental cleanings", "Dentist"],
    ["Family law", "LegalService"],
    ["Estate attorneys", "LegalService"],
  ] as const)("%s reads as %s", (service, type) => {
    expect(localBusinessType("trades_emergency", service)).toBe(type);
  });
});
