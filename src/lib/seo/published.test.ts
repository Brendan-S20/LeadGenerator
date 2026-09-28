import { describe, expect, it } from "vitest";
import { breadcrumbJsonLd } from "./index";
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

const ctx = { siteUrl: SITE, expectedType: "RoofingContractor" };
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

describe("breadcrumbJsonLd", () => {
  it("names crumbs from the nav label when given, and from the path otherwise", () => {
    const labelled = breadcrumbJsonLd({ path: "/roof-repair" }, SITE, "Acme", (p) => (p === "/roof-repair" ? "Roof Repair" : undefined));
    expect(labelled.itemListElement.map((i) => i.name)).toEqual(["Acme", "Roof Repair"]);
    expect(labelled.itemListElement[1]?.item).toBe(`${SITE}/roof-repair`);
    expect(breadcrumbJsonLd({ path: "/roof-repair" }, SITE, "Acme").itemListElement[1]?.name).toBe("roof repair");
  });
});
