import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { runQaGate } from "./qa";
import { carryFinancingTerms, carryMethodName, gateSafeTerms } from "./pre-gate";

/**
 * #520 v3 run (2026-12-08): the live model wrote "Financing available" with no
 * figure and left "The Deck Check" off three service pages, so the pipeline
 * gate discarded the rebuild with 4 blockers. This replays that output on the
 * roofing fixture, through the fake model (no paid call), and checks the
 * builder now carries the record's terms and method name onto those pages,
 * with the gate's rules unchanged.
 */

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const V3_RULES = ["pricing empty-financing-section", "methodology not-propagated"];

/** The roofing fixture with the v3 run's two defects written into the model's pages. */
function v3Fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-520-v3-"));
  cpSync(ROOFING, dir, { recursive: true });
  for (const file of readdirSync(join(dir, "pages"))) {
    const path = join(dir, "pages", file);
    const page = JSON.parse(readFileSync(path, "utf8"));
    for (const section of page.sections) {
      if (section.kind === "financing") {
        section.heading = "Financing available";
        section.body = "Financing is available on approved credit.";
      }
    }
    if (file !== "home.json") {
      // A service page that never names the method, as the v3 run wrote them.
      writeFileSync(path, JSON.stringify(page).replace(/the Deck Check/gi, "our inspection").replace(/Deck Check/g, "inspection"));
    } else {
      writeFileSync(path, JSON.stringify(page));
    }
  }
  return dir;
}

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

const facts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));

describe("#520 v3: the builder carries the record's financing terms and method name", () => {
  it("the replayed v3 pages, as written, hit the same 4 blockers", () => {
    const dir = v3Fixture();
    const pages = readdirSync(join(dir, "pages")).map((f) => SitePage.parse(JSON.parse(readFileSync(join(dir, "pages", f), "utf8"))));
    const hits = runQaGate(pages, facts(), JSON.parse(readFileSync(join(ROOFING, "plan.json"), "utf8")).pack, loadFixtureProof(ROOFING)).findings.filter((f) => f.severity === "blocker" && V3_RULES.includes(f.rule));
    expect(hits.map((h) => `${h.rule} ${h.where.split(" ")[0]}`).sort()).toEqual([
      "methodology not-propagated /gutters-and-siding",
      "methodology not-propagated /roof-repair",
      "methodology not-propagated /roof-replacement",
      "pricing empty-financing-section /",
    ]);
  });

  it("a build from that output passes the gate, with the terms and name from the record", async () => {
    configure(v3Fixture());
    const result = await generateSite(facts(), { proof: loadFixtureProof(ROOFING), surface: "preview" });
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result.qa.passed).toBe(true);
    const home = result.pages.find((p) => p.path === "/")!;
    expect(home.sections.find((s) => s.kind === "financing")!.body).toContain("Third party financing, 9.99% APR, no money down.");
    // The repayment period stays off the page: no payment schedule is on record (12 CFR 1026.24(d)).
    expect(home.sections.find((s) => s.kind === "financing")!.body).not.toContain("84 months");
    for (const path of ["/roof-repair", "/roof-replacement", "/gutters-and-siding"]) {
      const page = result.pages.find((p) => p.path === path)!;
      expect(JSON.stringify(page.sections)).toContain("The Deck Check");
    }
  });
});

describe("carryFinancingTerms and carryMethodName add nothing the record does not hold", () => {
  const page = (path: string, kind: "financing" | "process" | "hero", body: string): SitePage =>
    SitePage.parse({ path, title: "T", metaDescription: "A plain local page used in this test of the record carry.", sections: [{ kind, heading: "H", body }] });

  it("leaves a financing section alone when the record has no figure", () => {
    const f = { ...facts(), financing: "Financing available" };
    const out = carryFinancingTerms([page("/", "financing", "Ask us.")], f);
    expect(out.carried).toEqual([]);
    expect(out.pages[0]!.sections[0]!.body).toBe("Ask us.");
  });

  it("leaves a financing section with a figure alone", () => {
    const out = carryFinancingTerms([page("/", "financing", "0% for 12 months.")], facts());
    expect(out.carried).toEqual([]);
  });

  it("adds no method sentence without a method on record, or where the page already names it", () => {
    const none = carryMethodName([page("/roof-repair", "process", "We look.")], { ...facts(), methodology: undefined }, new Set(["/roof-repair"]));
    expect(none.carried).toEqual([]);
    const named = carryMethodName([page("/roof-repair", "process", "It starts with the deck check.")], facts(), new Set(["/roof-repair"]));
    expect(named.carried).toEqual([]);
    const outside = carryMethodName([page("/about", "process", "We look.")], facts(), new Set(["/roof-repair"]));
    expect(outside.carried).toEqual([]);
  });
});

describe("gateSafeTerms never changes what the offer means (Sentry, PR #526)", () => {
  const terms = (financing: string) => gateSafeTerms(BusinessFacts.parse({ ...(loadFixture(ROOFING, "facts.json") as object), financing }));
  it("drops only a bare repayment period", () => {
    expect(terms("Third party financing, 9.99% APR, up to 84 months, no money down")).toBe("Third party financing, 9.99% APR, no money down.");
  });
  it("reads 9.0% as a rate, not a 0% offer", () => {
    expect(terms("9.0% APR, up to 60 months")).toBe("9.0% APR.");
  });
  it("never splits inside a number", () => {
    expect(terms("Financing up to $25,000, 9.99% APR, up to 84 months")).toBe("Financing up to $25,000, 9.99% APR.");
  });
  it.each([
    "0% APR for 12 months, then 29.99% APR",
    "No interest if paid in full within 12 months, otherwise 29.99% APR",
    "0% APR, for 12 months, on approved credit",
    "Up to $10,000 financed at 6.9% interest",
    "4.99% APR, for 12 months, after that 19.99% APR",
    "4.99% APR, for 12 months, 19.99% APR thereafter",
    "4.99% APR, for 12 months",
  ])("carries nothing for %s", (financing) => {
    expect(terms(financing)).toBeNull();
  });
});

describe("a record with a thousands figure builds clean (Sentry, PR #526)", () => {
  it("passes the gate with the amount intact", async () => {
    configure(v3Fixture());
    const record = BusinessFacts.parse({ ...(loadFixture(ROOFING, "facts.json") as object), financing: "Financing up to $25,000, 9.99% APR, up to 84 months" });
    const result = await generateSite(record, { proof: loadFixtureProof(ROOFING), surface: "preview" });
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result.pages.find((p) => p.path === "/")!.sections.find((s) => s.kind === "financing")!.body).toContain("Financing up to $25,000, 9.99% APR.");
  });
});
