import { describe, expect, it } from "vitest";
import { legalEffectiveDate, readLegal } from "./control/_components/legal";
import { PRIVACY_PAGE_APPROVED, SAMPLES_GALLERY_APPROVED, TERMS_PAGE_APPROVED } from "./control/_components/launch-flags";
import { sitemapPaths } from "./_lib/crawl";
import sitemap from "./sitemap";

const TRADES = ["/websites-for-plumbers", "/websites-for-roofers", "/websites-for-hvac"];
const ON = { samples: true, privacy: true, terms: true, start: true };

/** Issue #26: the control host's sitemap.xml. */
describe("sitemap.xml on the control host", () => {
  it("with the gallery flag off: home, privacy and terms only", () => {
    expect(sitemapPaths({ ...ON, samples: false })).toEqual(["/", "/start", "/privacy", "/terms", ...TRADES]);
  });

  it("with the gallery flag on: the gallery joins, and no single sample page does (SG5, which rules over issue #267)", () => {
    const paths = sitemapPaths(ON);
    expect(paths).toEqual(["/", "/start", "/privacy", "/terms", "/samples", ...TRADES]);
    expect(paths.filter((p) => p.startsWith("/samples/"))).toEqual([]);
  });

  it("a legal page whose flag is off is left out, so the file never names a 404", () => {
    expect(sitemapPaths({ samples: false, privacy: false, terms: true })).toEqual(["/", "/terms", ...TRADES]);
    expect(sitemapPaths({ samples: false, privacy: true, terms: false })).toEqual(["/", "/privacy", ...TRADES]);
  });

  it("issue #267: /start joins only while START_FORM_LIVE is on", () => {
    expect(sitemapPaths({ ...ON, start: false })).not.toContain("/start");
    expect(sitemapPaths({ samples: false, privacy: false, terms: false })).toEqual(["/", ...TRADES]);
    expect(sitemapPaths(ON)).toContain("/start");
  });

  it("the served file follows the committed flags, with absolute URLs on the product domain", () => {
    expect(SAMPLES_GALLERY_APPROVED).toBe(true);
    const urls = sitemap().map((e) => e.url);
    expect(urls).toEqual([
      "https://customerready.app",
      "https://customerready.app/start",
      "https://customerready.app/privacy",
      "https://customerready.app/terms",
      "https://customerready.app/samples",
      "https://customerready.app/websites-for-plumbers",
      "https://customerready.app/websites-for-roofers",
      "https://customerready.app/websites-for-hvac",
    ]);
  });

  it("no tenant, preview, account, operator or checkout URL in any branch", () => {
    for (const samples of [false, true]) {
      for (const p of sitemapPaths({ ...ON, samples })) {
        expect(p).not.toMatch(/^\/(account|ops|checkout|claim|api|site|u|confirm|billing)(\/|$)/);
      }
    }
    for (const e of sitemap()) expect(new URL(e.url).host).toBe("customerready.app");
  });

  it("issue #274: privacy and terms carry the date their pages show; the rest carry none", () => {
    const byPath = Object.fromEntries(sitemap().map((e) => [new URL(e.url).pathname, e.lastModified]));
    const dateOf = (name: "privacy" | "terms") => legalEffectiveDate(readLegal(name));
    if (PRIVACY_PAGE_APPROVED) expect(byPath["/privacy"]).toBe(dateOf("privacy"));
    if (TERMS_PAGE_APPROVED) expect(byPath["/terms"]).toBe(dateOf("terms"));
    expect(byPath["/"]).toBeUndefined();
  });

  it("issue #274: legalEffectiveDate reads the document's own line", () => {
    expect(legalEffectiveDate("# Terms\n\n**Effective date: November 18, 2026**\n")).toBe("2026-11-18");
    expect(legalEffectiveDate("**Effective date: March 3, 2027**")).toBe("2027-03-03");
    expect(legalEffectiveDate("no date here")).toBeNull();
    expect(legalEffectiveDate("**Effective date: Smarch 3, 2027**")).toBeNull();
  });
});
