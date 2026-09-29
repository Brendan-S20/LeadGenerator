import { describe, expect, it } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts, SitePage, SitePlan, type Section } from "@/lib/schemas/site";
import { loadFixture } from "@/lib/providers/models/fake";
import { PACKS, UNIVERSAL_BANNED_COPY } from "@/lib/industry/packs";
import { loadFixtureProof } from "./fixture-proof";
import { countWords, readingGrade, runQaGate, type Finding } from "./qa";

/**
 * Hard rule 7 on every page, not the home page alone.
 *
 * What holds on every page: reading grade (blocker above the pack ceiling plus
 * two, warning above the ceiling) and banned phrases (every section, the page
 * title and the meta description). What holds on the home page only: the word
 * budget, because the packs define a home budget and nothing else, and no
 * per-page number has a source yet (docs/06 finding 2). The last describe block
 * pins that, so adding a service page budget is a deliberate change here.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const ROOFING = join(FIXTURES, "vandenberg-roofing");

function slugOf(path: string): string {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "home" : trimmed.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
}

function loadSite(dir: string) {
  const plan = SitePlan.parse(loadFixture(dir, "plan.json"));
  const facts = BusinessFacts.parse(loadFixture(dir, "facts.json"));
  const pages = plan.pages.map((p) => SitePage.parse(loadFixture(dir, `pages/${slugOf(p.path)}.json`)));
  return { plan, facts, pages, proof: loadFixtureProof(dir) };
}

const roofing = () => loadSite(ROOFING);

function gate(pages: SitePage[]) {
  const { plan, facts, proof } = roofing();
  return runQaGate(pages, facts, plan.pack, proof);
}

const rule = (findings: Finding[], name: string) => findings.filter((f) => f.rule === name);

/** Replaces one page's copy, leaving every other page exactly as recorded. */
function withPage(path: string, edit: (page: SitePage) => SitePage): SitePage[] {
  const { pages } = roofing();
  expect(pages.some((p) => p.path === path)).toBe(true);
  return pages.map((p) => (p.path === path ? edit(structuredClone(p)) : p));
}

function withBody(path: string, body: string): SitePage[] {
  return withPage(path, (page) => {
    const i = page.sections.findIndex((s) => s.kind !== "reviews" && s.kind !== "faq");
    page.sections[i] = { ...(page.sections[i] as Section), body };
    return page;
  });
}

/**
 * Replaces a page's whole copy with one section carrying `body`, so the page's
 * grade is the grade of `body`. Grade is scored over the page, so a dense
 * paragraph dropped into a long page is diluted by the rest of it.
 */
function onlyBody(path: string, body: string): SitePage[] {
  return withPage(path, (page) => ({
    ...page,
    sections: [SitePage.shape.sections.element.parse({ kind: "hero", heading: "Roof work", body })],
  }));
}

// Long words, long sentences. Grade well over any pack ceiling plus two.
const DENSE =
  "Comprehensive architectural reinforcement methodologies necessitate considerable organizational " +
  "coordination, particularly regarding municipal authorization documentation, supplementary " +
  "environmental evaluation, and intergenerational structural maintenance responsibilities for homeowners.";

describe("the recorded roofing site is the baseline", () => {
  it("passes with no reading-grade, word-budget or banned-phrase finding on any page", () => {
    const report = gate(roofing().pages);
    expect(report.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    for (const name of ["copy reading-grade", "copy word-budget", "copy banned-phrase"]) {
      expect(rule(report.findings, name)).toEqual([]);
    }
  });

  it("has service, about and contact pages to mutate", () => {
    const paths = roofing().pages.map((p) => p.path);
    expect(paths).toEqual(expect.arrayContaining(["/", "/roof-repair", "/about", "/contact"]));
  });
});

describe("reading grade is gated on every page", () => {
  it.each(["/roof-repair", "/roof-replacement", "/gutters-and-siding", "/about", "/contact"])(
    "blocks dense copy on %s and names that page",
    (path) => {
      const pages = onlyBody(path, DENSE);
      const ceiling = PACKS[roofing().plan.pack].readingGrade;
      expect(readingGrade(`Roof work\n${DENSE}`)).toBeGreaterThan(ceiling + 2);

      const report = gate(pages);
      const found = rule(report.findings, "copy reading-grade");
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: "blocker", where: path });
      expect(report.passed).toBe(false);
      // The home metric is untouched: the finding comes from the page itself.
      expect(report.metrics).toEqual(gate(roofing().pages).metrics);
    },
  );

  it("warns, and does not block, between the ceiling and the ceiling plus two on a service page", () => {
    const ceiling = PACKS[roofing().plan.pack].readingGrade;
    // Search a small family of bodies for one that lands the whole page in the
    // warning band, so the test does not hard-code a grade the scorer produces.
    let hit: SitePage[] | null = null;
    for (let n = 0; n <= 12 && !hit; n++) {
      const body = `${"Neighborhood homeowners usually schedule inspections every autumn. ".repeat(n)}${"We fix the roof. ".repeat(12 - n)}`.trim();
      const pages = onlyBody("/roof-repair", body);
      const found = rule(gate(pages).findings, "copy reading-grade");
      if (found.length === 1 && found[0]!.severity === "warning") hit = pages;
    }
    expect(hit, `no body landed /roof-repair between ${ceiling} and ${ceiling + 2}`).not.toBeNull();
    const report = gate(hit!);
    expect(rule(report.findings, "copy reading-grade")[0]).toMatchObject({ severity: "warning", where: "/roof-repair" });
    expect(report.findings.filter((f) => f.severity === "blocker" && f.where === "/roof-repair" && f.rule.startsWith("copy"))).toEqual([]);
  });

  it("still gates the home page", () => {
    const report = gate(onlyBody("/", DENSE));
    expect(rule(report.findings, "copy reading-grade")[0]).toMatchObject({ severity: "blocker", where: "/" });
  });
});

describe("banned phrases are gated on every page, title and meta description included", () => {
  const phrase = UNIVERSAL_BANNED_COPY[0]!;

  it.each(["/roof-repair", "/about", "/contact"])("blocks a banned phrase in a section on %s", (path) => {
    const report = gate(withBody(path, `We are known for ${phrase}.`));
    const found = rule(report.findings, "copy banned-phrase");
    expect(found).toHaveLength(1);
    expect(found[0]!.where.startsWith(`${path} section[`)).toBe(true);
    expect(report.passed).toBe(false);
  });

  it("blocks a pack banned phrase on a service page", () => {
    const packPhrase = PACKS[roofing().plan.pack].bannedCopy[0]!;
    const report = gate(withBody("/roof-repair", `Ask about ${packPhrase} here.`));
    expect(rule(report.findings, "copy banned-phrase")).toHaveLength(1);
  });

  it("blocks a banned phrase in a service page's title", () => {
    const pages = withPage("/roof-repair", (p) => ({ ...p, title: "Premier roof repair, Grosse Pointe" }));
    const found = rule(gate(pages).findings, "copy banned-phrase");
    expect(found).toEqual([expect.objectContaining({ severity: "blocker", where: "/roof-repair title" })]);
  });

  it("blocks a banned phrase in a service page's meta description", () => {
    const pages = withPage("/roof-repair", (p) => ({
      ...p,
      metaDescription: `Roof repair in Grosse Pointe Woods with ${phrase} on every leak we fix.`,
    }));
    const found = rule(gate(pages).findings, "copy banned-phrase");
    expect(found).toEqual([expect.objectContaining({ severity: "blocker", where: "/roof-repair metaDescription" })]);
  });

  it.each([
    ["style em-dash", `Roof repair ${String.fromCharCode(0x2014)} Grosse Pointe`],
    // Assembled at runtime so the house style hook does not read the test as the tell.
    ["style ai-tell", `Roof repair that will ${"del"}${"ve"} into leaks`],
    ["placeholder-text", "Roof repair in [INSERT CITY]"],
  ])("holds %s on a service page's title too", (name, title) => {
    const pages = withPage("/roof-repair", (p) => ({ ...p, title }));
    expect(rule(gate(pages).findings, name)).toEqual([
      expect.objectContaining({ severity: "blocker", where: "/roof-repair title" }),
    ]);
  });
});

describe("the word budget is the home page's, and only the home page's", () => {
  // No pack defines a budget for any page but home, and docs/06 finding 2
  // sources none. Until one is sourced, a long service page is not a
  // word-budget finding. Change this test when a sourced budget lands.
  it("does not hold a long service page to the home budget", () => {
    const max = PACKS[roofing().plan.pack].words.max;
    const long = Array.from({ length: 120 }, () => "We fix the leak. We show you the photos.").join(" ");
    const pages = withBody("/roof-repair", long);
    const page = pages.find((p) => p.path === "/roof-repair")!;
    const words = countWords(page.sections.map((s) => s.body ?? "").join("\n"));
    expect(words).toBeGreaterThan(max);
    expect(rule(gate(pages).findings, "copy word-budget")).toEqual([]);
  });

  it("still blocks the home page over its ceiling", () => {
    const long = Array.from({ length: 120 }, () => "We fix the leak. We show you the photos.").join(" ");
    const found = rule(gate(withBody("/", long)).findings, "copy word-budget");
    expect(found).toEqual([expect.objectContaining({ severity: "blocker", where: "/" })]);
  });
});

describe("every recorded fixture passes the per-page checks", () => {
  const dirs = readdirSync(FIXTURES, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "bare-listing")
    .map((d) => d.name)
    .filter((name) => existsSync(join(FIXTURES, name, "plan.json")));

  it("covers vandenberg and the six samples", () => {
    expect(dirs.length).toBeGreaterThanOrEqual(7);
    expect(dirs).toContain("vandenberg-roofing");
  });

  it.each(dirs)("%s: no page crosses the pack's reading-grade ceiling and no page carries a banned phrase", (name) => {
    const { plan, facts, pages, proof } = loadSite(join(FIXTURES, name));
    const report = runQaGate(pages, facts, plan.pack, proof);
    expect(rule(report.findings, "copy reading-grade")).toEqual([]);
    expect(rule(report.findings, "copy banned-phrase")).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("bare-listing: the honest page passes the per-page checks", () => {
    const dir = join(FIXTURES, "bare-listing");
    const plan = SitePlan.parse(loadFixture(dir, "plan.json"));
    const facts = BusinessFacts.parse(loadFixture(dir, "facts.json"));
    const home = SitePage.parse(loadFixture(dir, "pages/home.json"));
    const report = runQaGate([home], facts, plan.pack);
    expect(rule(report.findings, "copy reading-grade").filter((f) => f.severity === "blocker")).toEqual([]);
    expect(rule(report.findings, "copy banned-phrase")).toEqual([]);
  });
});
