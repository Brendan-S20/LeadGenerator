import { describe, expect, it } from "vitest";
import { canonicalUrl, isTenantCrawlPath, storedOrigin, tenantRobotsTxt, tenantSitemapXml, withCanonical } from "./crawl";

/** Issue #41: a tenant host's robots.txt, sitemap.xml and canonical, from the approval verdict. */

describe("tenant crawl files", () => {
  it("robots.txt: Disallow everything unless approved; approved allows and names the sitemap on the canonical origin", () => {
    expect(tenantRobotsTxt(false, "https://a.customerready.app")).toBe("User-agent: *\nDisallow: /\n");
    expect(tenantRobotsTxt(true, "https://a.customerready.app")).toBe("User-agent: *\nAllow: /\n\nSitemap: https://a.customerready.app/sitemap.xml\n");
  });

  it("sitemap.xml lists the given paths on the origin, the home page as the bare origin, escaped", () => {
    const xml = tenantSitemapXml("https://a.customerready.app", ["/", "/roof-repair", "/a&b"]);
    expect(xml).toContain("<loc>https://a.customerready.app</loc>");
    expect(xml).toContain("<loc>https://a.customerready.app/roof-repair</loc>");
    expect(xml).toContain("<loc>https://a.customerready.app/a&amp;b</loc>");
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it("only the two exact paths are crawl files", () => {
    expect(isTenantCrawlPath("/robots.txt")).toBe(true);
    expect(isTenantCrawlPath("/sitemap.xml")).toBe(true);
    expect(isTenantCrawlPath("/robots.txt/x")).toBe(false);
    expect(isTenantCrawlPath("/sitemap")).toBe(false);
    expect(canonicalUrl("https://x.example", "/")).toBe("https://x.example");
    expect(canonicalUrl("https://x.example", "/p")).toBe("https://x.example/p");
  });

  it("withCanonical: rewritten to the canonical origin when indexable, removed when not, untouched when absent", () => {
    const doc = '<head>\n<link rel="canonical" href="https://a.customerready.app/p">\n<title>x</title></head>';
    expect(withCanonical(doc, true, "https://a.example", "/p")).toBe('<head>\n<link rel="canonical" href="https://a.example/p">\n<title>x</title></head>');
    expect(withCanonical(doc, false, "https://a.example", "/p")).toBe("<head>\n<title>x</title></head>");
    expect(withCanonical("<head><title>x</title></head>", true, "https://a.example", "/p")).toBe("<head><title>x</title></head>");
  });

  it("withCanonical moves the JSON-LD URLs (LocalBusiness url, breadcrumb items) to the canonical origin, and nothing outside the scripts", () => {
    const doc =
      '<head>\n<link rel="canonical" href="https://a.customerready.app/p">\n' +
      '<script type="application/ld+json">{"@type":"RoofingContractor","url":"https://a.customerready.app","name":"A"}</script>\n' +
      '<script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[{"item":"https://a.customerready.app/p"}]}</script>\n' +
      '</head><body><a href="https://a.customerready.app/p">here</a></body>';
    const out = withCanonical(doc, true, "https://a.example", "/p");
    expect(out).toContain('"url":"https://a.example"');
    expect(out).toContain('{"item":"https://a.example/p"}');
    expect(out).toContain('<a href="https://a.customerready.app/p">here</a>');
    // Same origin: the scripts are untouched.
    expect(withCanonical(doc, true, "https://a.customerready.app", "/p")).toBe(doc.replace("\n<title>", "\n<title>"));
    expect(storedOrigin(doc)).toBe("https://a.customerready.app");
    expect(storedOrigin("<head></head>")).toBeNull();
  });
});
