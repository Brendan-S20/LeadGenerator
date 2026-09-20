import { describe, expect, it, beforeEach } from "vitest";
import { join } from "node:path";
import { SitePage } from "@/lib/schemas/site";
import { BusinessFacts } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { generateSite } from "./run";
import { checkTheme, runQaGate } from "./qa";
import { renderSite } from "@/lib/render/html";
import { THEME_IDS } from "@/lib/design/themes";

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const ROOFING = join(FIXTURES, "vandenberg-roofing");
const BARE = join(FIXTURES, "bare-listing");

function configure(dir: string) {
  setProviders({
    models: fakeModelProvider(dir),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

describe("generation pipeline, end to end on fixtures", () => {
  beforeEach(() => configure(ROOFING));

  it("produces a five page site that passes the QA gate", async () => {
    const facts = BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
    const result = await generateSite(facts);

    expect(result.pages).toHaveLength(5);
    expect(result.qa.findings).toEqual([]);
    expect(result.qa.passed).toBe(true);
  });

  it("renders every page to standards-shaped HTML", async () => {
    const facts = BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
    const result = await generateSite(facts);

    for (const page of result.pages) {
      const html = renderSite({
        facts,
        plan: result.plan,
        pages: result.pages,
        activePath: page.path,
        siteUrl: "https://example.test",
      });
      expect(html.startsWith("<!doctype html>")).toBe(true);
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('href="#main"');
      expect(html).toContain("application/ld+json");
      expect(html).toContain(facts.phone!);
      // No JavaScript beyond the structured data block. This is a brochure site.
      expect(html.match(/<script(?! type="application\/ld\+json")/)).toBeNull();
    }
  });

  it("passes WCAG AA on the chosen theme", async () => {
    const facts = BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
    const result = await generateSite(facts);
    expect(checkTheme(result.plan.theme)).toEqual([]);
  });
});

describe("the design system", () => {
  it.each(THEME_IDS)("theme %s passes WCAG AA on every rendered pair", (id) => {
    expect(checkTheme(id)).toEqual([]);
  });

  it("renders the same content in every theme without losing sections", async () => {
    const facts = BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
    configure(ROOFING);
    const result = await generateSite(facts);

    for (const id of THEME_IDS) {
      const html = renderSite({
        facts,
        plan: { ...result.plan, theme: id },
        pages: result.pages,
        activePath: "/",
        siteUrl: "https://example.test",
      });
      expect(html).toContain(`data-theme="${id}"`);
      for (const section of result.pages[0]!.sections) {
        expect(html).toContain(section.heading.replace(/&/g, "&amp;"));
      }
    }
  });
});

describe("the hostile fixture", () => {
  it("writes a short honest page from four facts", async () => {
    configure(BARE);
    const facts = BusinessFacts.parse(loadFixture(BARE, "facts.json"));
    const result = await generateSite(facts);
    expect(result.qa.passed).toBe(true);
    // Thin input must produce a thin site, not an invented one.
    expect(result.pages[0]!.sections.length).toBeLessThanOrEqual(3);
  });

  it("rejects the fabricated version, naming every invented claim", () => {
    const facts = BusinessFacts.parse(loadFixture(BARE, "facts.json"));
    const bad = SitePage.parse(loadFixture(BARE, "pages/home-hallucinated.json"));
    const report = runQaGate([bad], facts);

    expect(report.passed).toBe(false);
    const fields = report.findings
      .filter((f) => f.rule === "INV-9 unsourced-claim")
      .map((f) => f.detail);
    expect(fields.some((d) => d.includes("yearFounded"))).toBe(true);
    expect(fields.some((d) => d.includes("licenses"))).toBe(true);
    expect(fields.some((d) => d.includes("differentiators"))).toBe(true);
  });
});
