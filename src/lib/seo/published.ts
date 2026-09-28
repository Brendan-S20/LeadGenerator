import type { BusinessFacts } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";
import { schemaOrgBusinessType } from "@/lib/pipeline/dress";
import { parseDocument } from "./footprint";

/**
 * What a published page's head must carry for search, checked on the rendered
 * HTML. docs/08-seo-standard.md sections 3 and 5; BACKLOG 10d.
 *
 * Lighthouse's SEO category cannot see most of this: it does not read the
 * JSON-LD type, does not know a BreadcrumbList is expected, and does not know
 * which host the site is published on. Each rule below names its source.
 *
 * Not wired into any gate. Wiring it into the publish path is the
 * pipeline-engineer's and platform-engineer's call; this file only measures.
 */

export interface PublishedPage {
  readonly path: string;
  readonly html: string;
}

export interface SeoFinding {
  readonly rule: string;
  readonly where: string;
  readonly detail: string;
}

export interface PublishedSeoContext {
  /** The origin the site is published on, for example `https://www.example.com`. */
  readonly siteUrl: string;
  /**
   * The tenant's confirmed facts and pack. The expected `@type` is pipeline's
   * `schemaOrgBusinessType`, the INV-9 guarded pick the page is built with,
   * never `localBusinessType`'s raw pick.
   */
  readonly facts: BusinessFacts;
  readonly packId: PackId;
}

const typesOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(typesOf);
  if (value && typeof value === "object") {
    const t = (value as Record<string, unknown>)["@type"];
    const graph = (value as Record<string, unknown>)["@graph"];
    return [...(typeof t === "string" ? [t] : Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : []), ...typesOf(graph)];
  }
  return [];
};

export function publishedSeoFindings(pages: readonly PublishedPage[], ctx: PublishedSeoContext): SeoFinding[] {
  const findings: SeoFinding[] = [];
  const host = new URL(ctx.siteUrl).host;
  const expectedType = schemaOrgBusinessType(ctx.facts, ctx.packId);
  const titles = new Map<string, string[]>();
  const descriptions = new Map<string, string[]>();

  for (const page of pages) {
    const doc = parseDocument(page.html);
    const where = page.path;

    /* [G] noindex keeps a page out of the index. A published page carrying it
       is invisible, which is what the preview is for and a published site is not. */
    if (/<meta\b[^>]*name="robots"[^>]*noindex/i.test(page.html)) {
      findings.push({ rule: "noindex", where, detail: "A published page carries a robots noindex meta tag." });
    }

    /* [G] rel=canonical is a strong hint. Pointing it at another host (the
       preview subdomain, which is served noindex) hands Google a canonical it
       cannot index. */
    const canonical = /<link\b[^>]*rel="canonical"[^>]*href="([^"]*)"/i.exec(page.html)?.[1];
    if (!canonical) {
      findings.push({ rule: "canonical-missing", where, detail: "No rel=canonical." });
    } else {
      let canonHost = "";
      try {
        canonHost = new URL(canonical).host;
      } catch {
        /* reported below */
      }
      if (canonHost !== host) {
        findings.push({ rule: "canonical-host", where, detail: `Canonical ${canonical} is not on the published host ${host}.` });
      }
    }

    if (!doc.title) findings.push({ rule: "title-missing", where, detail: "No <title>." });
    else titles.set(doc.title, [...(titles.get(doc.title) ?? []), where]);
    if (!doc.description) findings.push({ rule: "description-missing", where, detail: "No meta description." });
    else descriptions.set(doc.description, [...(descriptions.get(doc.description) ?? []), where]);

    /* [G] LocalBusiness with the correct subtype. docs/08 section 3. */
    const types = typesOf(doc.jsonLd);
    if (!types.includes(expectedType)) {
      findings.push({
        rule: "localbusiness-subtype",
        where,
        detail: `JSON-LD types [${types.join(", ")}] do not include the tenant's subtype ${expectedType}.`,
      });
    }
    /* [G] BreadcrumbList is the other documented type. The home page is the
       root of the trail, so it is the one page that may go without. */
    if (page.path !== "/" && !types.includes("BreadcrumbList")) {
      findings.push({ rule: "breadcrumb-missing", where, detail: "No BreadcrumbList JSON-LD on an interior page." });
    }
    /* [G] FAQPage and HowTo produce nothing in Search. docs/08 section 3. */
    for (const dead of ["FAQPage", "HowTo"]) {
      if (types.includes(dead)) findings.push({ rule: "dead-schema", where, detail: `${dead} markup ships and produces no search feature.` });
    }
  }

  /* Distinct content per page is the real requirement (docs/08 section 3);
     a duplicated title or description is the cheapest signal that it is not. */
  for (const [title, where] of titles) {
    if (where.length > 1) findings.push({ rule: "title-duplicate", where: where.join(", "), detail: `"${title}" on ${where.length} pages.` });
  }
  for (const [d, where] of descriptions) {
    if (where.length > 1) findings.push({ rule: "description-duplicate", where: where.join(", "), detail: `"${d.slice(0, 60)}" on ${where.length} pages.` });
  }
  return findings;
}
