import { describe, expect, it } from "vitest";
import { sitemapDate, tenantLegalSitemapPaths, tenantSitemapXml, withCanonical } from "./crawl";

/** Issue #478: customer-site SEO checklist fixes S2, S3 and the og:url half of P1. */

describe("issue #478 crawl fixes", () => {
  it("S3: a lastmod only where one is given, and a path listed once at its first place", () => {
    const xml = tenantSitemapXml("https://www.a.example", [
      { path: "/", lastmod: "2026-12-01" },
      { path: "/roof-repair", lastmod: "2026-12-01" },
      { path: "/privacy" },
      "/privacy",
      { path: "/shop", lastmod: null },
    ]);
    expect(xml).toContain("<url><loc>https://www.a.example</loc><lastmod>2026-12-01</lastmod></url>");
    expect(xml).toContain("<url><loc>https://www.a.example/roof-repair</loc><lastmod>2026-12-01</lastmod></url>");
    expect(xml).toContain("<url><loc>https://www.a.example/privacy</loc></url>");
    expect(xml).toContain("<url><loc>https://www.a.example/shop</loc></url>");
    expect(xml.match(/\/privacy</g)).toHaveLength(1);
  });

  it("S3: the publish timestamp becomes its calendar date; nothing or junk gives none", () => {
    expect(sitemapDate("2026-11-10T15:04:05.000Z")).toBe("2026-11-10");
    expect(sitemapDate(null)).toBeNull();
    expect(sitemapDate(undefined)).toBeNull();
    expect(sitemapDate("not a date")).toBeNull();
  });

  it("S2: /privacy always; /terms only while the texting program is on", () => {
    expect(tenantLegalSitemapPaths(false)).toEqual(["/privacy"]);
    expect(tenantLegalSitemapPaths(true)).toEqual(["/privacy", "/terms"]);
  });

  it("P1: og:url moves to the canonical with the canonical link, and is left alone on a noindex page", () => {
    const doc = '<head>\n<link rel="canonical" href="https://a.customerready.app/privacy">\n<meta property="og:url" content="https://a.customerready.app/privacy"></head>';
    expect(withCanonical(doc, true, "https://www.a.example", "/privacy")).toBe(
      '<head>\n<link rel="canonical" href="https://www.a.example/privacy">\n<meta property="og:url" content="https://www.a.example/privacy"></head>',
    );
    expect(withCanonical(doc, false, "https://www.a.example", "/privacy")).toBe('<head>\n<meta property="og:url" content="https://a.customerready.app/privacy"></head>');
  });
});
