import { describe, expect, it, beforeEach } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { checkTheme, runQaGate } from "./qa";
import { renderSite } from "@/lib/render/html";
import { THEME_IDS } from "@/lib/design/themes";
import { PACKS } from "@/lib/industry/packs";
import { canPublishCityPage, capSitePlan, cityPageCap, cityPageGateFailures, localBusinessType, pageCapViolations, townPagesOf } from "@/lib/seo";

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

const roofingFacts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const roofingProof = () => loadFixtureProof(ROOFING);

describe("generation pipeline, end to end on the trades fixture", () => {
  beforeEach(() => configure(ROOFING));

  it("produces a six page site that passes the QA gate", async () => {
    // The roofing fixture renders a reviews section on two pages, so the gate
    // needs the site's proof feed to check what those sections will actually
    // be filled with. Preview surface: the feed's invented composite reviews
    // are allowed here. Ruling 2026-09-21b, 10l.
    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview" });
    expect(result.pages).toHaveLength(6);
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result.qa.passed).toBe(true);
  });

  it("keeps the home page inside the pack's word budget and reading grade", async () => {
    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview" });
    const budget = PACKS[result.plan.pack].words;
    expect(result.qa.metrics.words).toBeLessThanOrEqual(budget.max);
    expect(result.qa.metrics.words).toBeGreaterThanOrEqual(budget.min);
    // Fifth to seventh grade is where the measured conversion advantage is.
    expect(result.qa.metrics.readingGrade).toBeLessThanOrEqual(PACKS[result.plan.pack].readingGrade);
  });

  it("includes every section the trades pack requires", async () => {
    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview" });
    const present = new Set(result.pages[0]!.sections.map((s) => s.kind));
    for (const required of PACKS[result.plan.pack].required) {
      expect(present.has(required)).toBe(true);
    }
  });

  it("gives every confirmed service its own page", async () => {
    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview" });
    // A dedicated page per service is the best supported on-site ranking factor.
    const servicePages = result.plan.pages.filter((p) => /roof|gutter|siding/.test(p.path));
    expect(servicePages.length).toBeGreaterThanOrEqual(3);
  });

  it("renders reviews with the town and job type, not just stars", async () => {
    const facts = roofingFacts();
    const result = await generateSite(facts, { proof: roofingProof(), surface: "preview" });
    const html = renderSite({
      facts,
      plan: result.plan,
      pages: result.pages,
      activePath: "/",
      siteUrl: "https://example.test",
      proof: roofingProof(),
    });
    expect(html).toContain("St. Clair Shores");
    expect(html).toContain("Roof replacement");
    // The four star review is shown. Suppressing it is an FTC problem and a
    // conversion problem: rating credibility peaks between 4.0 and 4.7.
    expect(html).toContain("Good work on the gutters");
  });

  it("renders standards-shaped HTML with no JavaScript", async () => {
    const facts = roofingFacts();
    const result = await generateSite(facts, { proof: roofingProof(), surface: "preview" });
    for (const page of result.pages) {
      const html = renderSite({
        facts,
        plan: result.plan,
        pages: result.pages,
        activePath: page.path,
        siteUrl: "https://example.test",
        proof: roofingProof(),
      });
      expect(html.startsWith("<!doctype html>")).toBe(true);
      expect(html).toContain('href="#main"');
      expect(html).toContain("application/ld+json");
      expect(html).toContain('rel="canonical"');
      expect(html).toContain(facts.phone!);
      expect(html.match(/<script(?! type="application\/ld\+json")/)).toBeNull();
    }
  });
});

describe("the design system", () => {
  it.each(THEME_IDS)("theme %s passes WCAG AA on every rendered pair", (id) => {
    expect(checkTheme(id)).toEqual([]);
  });

  it("renders the same content in every theme the pack allows", async () => {
    configure(ROOFING);
    const facts = roofingFacts();
    const result = await generateSite(facts);
    for (const id of PACKS[result.plan.pack].themes) {
      const html = renderSite({
        facts,
        plan: { ...result.plan, theme: id },
        pages: result.pages,
        activePath: "/",
        siteUrl: "https://example.test",
      });
      expect(html).toContain(`data-theme="${id}"`);
    }
  });
});

describe("the hostile fixture", () => {
  beforeEach(() => configure(BARE));

  it("refuses to publish a trades site from four facts, and says what is missing", async () => {
    const facts = BusinessFacts.parse(loadFixture(BARE, "facts.json"));
    const result = await generateSite(facts);

    // This is the point of the fixture. A business with no proof cannot get a
    // compliant trades page, and the gate produces the onboarding checklist
    // rather than inventing the proof.
    expect(result.qa.passed).toBe(false);
    const missing = result.qa.findings
      .filter((f) => f.rule === "pack missing-required-section")
      .map((f) => f.detail);
    expect(missing.some((d) => d.includes("trust_bar"))).toBe(true);
    expect(missing.some((d) => d.includes("reviews"))).toBe(true);
    // Issue #225: this run is a preview. availability's only source is
    // responsePromise, which the record lacks, so on a preview the section is
    // waived and the field is an owner to-do (a warning), never invented.
    expect(missing.some((d) => d.includes("availability"))).toBe(false);
    const waived = result.qa.findings.filter((f) => f.rule === "pack required-section-waived");
    expect(waived.map((f) => f.severity)).toEqual(["warning"]);
    expect(waived[0]!.detail).toContain('"availability" section');
    const data = result.qa.findings.filter((f) => f.rule === "pack missing-required-data");
    expect(data.map((f) => [f.severity, f.where])).toEqual([["warning", "business_facts.responsePromise"]]);

    // On publish the same pages are refused for all of it, exactly as before.
    const published = runQaGate(result.pages, facts, "trades_emergency", undefined, "publish").findings.filter((f) => f.severity === "blocker");
    expect(published.some((f) => f.rule === "pack missing-required-section" && f.detail.includes('"availability"'))).toBe(true);
    expect(published.some((f) => f.rule === "pack missing-required-data" && f.where === "business_facts.responsePromise")).toBe(true);
    expect(published.some((f) => f.rule === "pack required-section-waived")).toBe(false);
  });

  it("rejects the fabricated version, naming every invented claim", () => {
    const facts = BusinessFacts.parse(loadFixture(BARE, "facts.json"));
    const bad = SitePage.parse(loadFixture(BARE, "pages/home-hallucinated.json"));
    const report = runQaGate([bad], facts, "trades_emergency");

    expect(report.passed).toBe(false);
    const fields = report.findings.filter((f) => f.rule === "INV-9 unsourced-claim").map((f) => f.detail);
    expect(fields.some((d) => d.includes("yearFounded"))).toBe(true);
    expect(fields.some((d) => d.includes("licenses"))).toBe(true);
    expect(fields.some((d) => d.includes("differentiators"))).toBe(true);
  });

  it("raises exactly the INV-9 blockers expected-qa.json lists, and every other rule it names", () => {
    type Offer = { rule: string; where: string; claim: string; match: string };
    type Unsourced = { rule: string; sourceField: string };
    const expected = loadFixture(BARE, "expected-qa.json") as {
      home: { blockers: string[] };
      "home-hallucinated": { blockers: Array<Offer | Unsourced>; alsoBlocks: string[] };
    };
    const facts = BusinessFacts.parse(loadFixture(BARE, "facts.json"));
    // expected-qa.json is the publish refusal, which issue #225 leaves
    // unchanged; the preview waivers are pinned in the test above.
    const gate = (file: string) => {
      const page = SitePage.parse(loadFixture(BARE, `pages/${file}.json`));
      return runQaGate([page], facts, "trades_emergency", undefined, "publish").findings.filter((f) => f.severity === "blocker");
    };
    // "rule: field-or-kind", the shape the file uses for the non-INV-9 rules.
    const short = (f: { rule: string; where: string; detail: string }) =>
      f.rule === "pack missing-required-section"
        ? `${f.rule}: ${/"([a-z_]+)" section/.exec(f.detail)?.[1]}`
        : f.rule === "pack missing-required-data"
          ? `${f.rule}: ${f.where.replace("business_facts.", "")}`
          : f.rule;
    const inv9 = (f: { rule: string; where: string; detail: string }): Offer | Unsourced | null => {
      if (f.rule === "INV-9 unsourced-claim") return { rule: f.rule, sourceField: /business_facts\.(\w+)/.exec(f.detail)![1]! };
      if (f.rule === "INV-9 unsupported-offer") {
        const m = /"(.+?)" \((\w+)\)/.exec(f.detail)!;
        return { rule: f.rule, where: f.where, claim: m[2]!, match: m[1]! };
      }
      return null;
    };
    const key = (x: object) => JSON.stringify(Object.entries(x).sort());

    const honest = gate("home");
    expect(honest.filter((f) => f.rule.startsWith("INV-9"))).toEqual([]);
    expect(honest.map(short).sort()).toEqual([...expected.home.blockers].sort());

    const fabricated = gate("home-hallucinated");
    const found = fabricated.map(inv9).filter((x): x is Offer | Unsourced => x !== null);
    expect(found.map(key).sort()).toEqual(expected["home-hallucinated"].blockers.map(key).sort());
    for (const rule of expected["home-hallucinated"].alsoBlocks) expect(fabricated.map(short)).toContain(rule);
  });
});

describe("SEO rules", () => {
  it("blocks a city page that is a template with a city name in it", () => {
    const verdict = canPublishCityPage({ city: "Sterling Heights", linkedFromNav: true });
    expect(verdict.publishable).toBe(false);
    expect(verdict.missing.length).toBeGreaterThanOrEqual(3);
  });

  it("publishes a city page that carries material find-and-replace could not produce", () => {
    const verdict = canPublishCityPage({
      city: "St. Clair Shores",
      localJob: "Storm damage, two slopes replaced on a 1955 ranch, May 2026",
      localPhoto: true,
      localDetail: "Most of the lakefront streets here have original plank decking under the shingles",
      linkedFromNav: true,
    });
    expect(verdict.publishable).toBe(true);
  });

  it("bounds city pages to the territory actually served", () => {
    expect(cityPageCap(["a", "b", "c"])).toBe(3);
    expect(cityPageCap(new Array(40).fill("x"))).toBe(3);
    expect(cityPageCap(new Array(40).fill("x"), "command")).toBe(15);
  });

  it("keeps service and town pages in owner-confirmed order for the tier", () => {
    const facts = BusinessFacts.parse({
      tenantId: "00000000-0000-0000-0000-000000000099",
      legalName: "Cap Test LLC",
      displayName: "Cap Test",
      services: [
        { name: "Service One" },
        { name: "Service Two" },
        { name: "Service Three" },
        { name: "Service Four" },
        { name: "Service Five" },
        { name: "Service Six" },
      ],
      serviceArea: ["Town One", "Town Two", "Town Three", "Town Four"],
    });
    const plan = {
      tone: "plainspoken",
      theme: "ironwood",
      pack: "trades_replacement",
      pages: [
        { path: "/", title: "Cap Test", navLabel: "Home", purpose: "Home", sections: ["hero"] },
        { path: "/service-one", title: "Service One", navLabel: "One", purpose: "Service One", sections: ["hero"] },
        { path: "/service-six", title: "Service Six", navLabel: "Six", purpose: "Service Six", sections: ["hero"] },
        { path: "/town-one", title: "Town One", navLabel: "Town One", purpose: "Town One", sections: ["hero"] },
        { path: "/town-four", title: "Town Four", navLabel: "Town Four", purpose: "Town Four", sections: ["hero"] },
      ],
    } as const;
    const capped = capSitePlan(SitePlan.parse(plan), facts, "foundation");
    expect(capped.pages.map((p) => p.path)).toEqual(["/", "/service-one", "/town-one"]);
    expect(pageCapViolations(SitePlan.parse(plan).pages, facts, "foundation").map((v) => [v.kind, v.path])).toEqual([
      ["service", "/service-six"],
      ["town", "/town-four"],
    ]);
  });

  // Issue #478 (T7): five Foundation service pages titled "<Service> in <City>"
  // for the one service-area town were all counted as town pages and blocked.
  it("does not count a service page that names its town as a town page", () => {
    const facts = BusinessFacts.parse({
      tenantId: "00000000-0000-0000-0000-000000000099",
      legalName: "Cap Test LLC",
      displayName: "Cap Test",
      services: ["Roof repair", "Roof replacement", "Gutters", "Siding", "Skylights"].map((name) => ({ name })),
      serviceArea: ["Troy"],
    });
    const services = facts.services.map((s) => s.name);
    const pages = [
      { path: "/", title: "Cap Test", navLabel: "Home", purpose: "Home", sections: ["hero"] },
      ...services.map((name) => ({ path: `/${name.toLowerCase().replace(/\s+/g, "-")}`, title: `${name} in Troy`, navLabel: name.slice(0, 20), purpose: `${name} in Troy`, sections: ["hero"] })),
      // A service page whose name does not repeat the service exactly still is not a town page.
      { path: "/tune-ups", title: "Tune-ups in Troy", navLabel: "Tune-ups", purpose: "Seasonal tune-ups for Troy homes", sections: ["hero"] },
    ];
    const plan = SitePlan.parse({ tone: "plainspoken", theme: "ironwood", pack: "trades_replacement", pages });
    expect(pageCapViolations(plan.pages, facts, "foundation").filter((v) => v.kind === "town")).toEqual([]);
    expect(capSitePlan(plan, facts, "foundation").pages).toHaveLength(pages.length);
    expect(townPagesOf(plan.pages, facts)).toEqual([]);
  });

  // Issue #478, Sentry on e6e163a: a town page whose title names a service is still a town page.
  it("counts and gates a town page whose title names a service", () => {
    const towns = ["Troy", "Clawson", "Royal Oak", "Berkley", "Ferndale", "Madison Heights", "Hazel Park", "Birmingham"];
    const facts = BusinessFacts.parse({
      tenantId: "00000000-0000-0000-0000-000000000099",
      legalName: "Cap Test LLC",
      displayName: "Cap Test",
      services: [{ name: "Roof Repair" }],
      serviceArea: towns,
    });
    const slug = (t: string) => t.toLowerCase().replace(/\s+/g, "-");
    const pages = [
      { path: "/", title: "Cap Test", navLabel: "Home", purpose: "Home", sections: ["hero"] },
      ...towns.map((t) => ({ path: `/${slug(t)}`, title: `Roof Repair in ${t}`, navLabel: t, purpose: `Roof repair in ${t}`, sections: ["hero"] })),
    ];
    const plan = SitePlan.parse({ tone: "plainspoken", theme: "ironwood", pack: "trades_replacement", pages });
    expect(capSitePlan(plan, facts, "foundation").pages.map((p) => p.path)).toEqual(["/", "/troy", "/clawson", "/royal-oak"]);
    expect(pageCapViolations(plan.pages, facts, "foundation").some((v) => v.kind === "town" && v.path === "*")).toBe(true);
    expect(cityPageGateFailures(plan.pages, facts).map((f) => f.path)).toEqual(towns.map((t) => `/${slug(t)}`));
    // Command's noindex ad landing pages are counted on the cap but are not judged as town pages.
    expect(townPagesOf([{ path: "/go/roof-repair-troy", title: "Roof Repair in Troy" }], facts)).toEqual([]);
  });

  // Issue #478 (T8): the city page gate runs on the publish path. With no
  // per-town evidence in the facts, a town page is blocked with what it lacks.
  it("gates a town page with canPublishCityPage", () => {
    const facts = BusinessFacts.parse({
      tenantId: "00000000-0000-0000-0000-000000000099",
      legalName: "Cap Test LLC",
      displayName: "Cap Test",
      services: [{ name: "Roof repair" }],
      serviceArea: ["Troy", "Sterling Heights"],
    });
    const pages = [
      { path: "/roof-repair", title: "Roof repair in Troy" },
      { path: "/areas/sterling-heights", title: "Roofing in Sterling Heights" },
    ];
    expect(townPagesOf(pages, facts)).toEqual([{ path: "/areas/sterling-heights", town: "Sterling Heights" }]);
    const failures = cityPageGateFailures(pages, facts);
    expect(failures.map((f) => f.path)).toEqual(["/areas/sterling-heights"]);
    expect(failures[0]!.missing.length).toBe(3);
  });

  it("trims the generated plan before WRITE for the tenant tier", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cr-cap-fixture-"));
    mkdirSync(join(dir, "pages"));
    const services = Array.from({ length: 6 }, (_, i) => ({ name: `Service ${i + 1}` }));
    const plan = {
      tone: "plainspoken",
      theme: "ironwood",
      pack: "trades_replacement",
      pages: [
        { path: "/", title: "Cap Test", navLabel: "Home", purpose: "Home", sections: ["hero"] },
        ...services.map((service) => ({
          path: `/${service.name.toLowerCase().replace(/\s+/g, "-")}`,
          title: service.name,
          navLabel: service.name,
          purpose: service.name,
          sections: ["hero"],
        })),
      ],
    };
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    const page = (path: string, title: string) => ({
      path,
      title,
      metaDescription: "A plain local service page written from confirmed facts for this cap test.",
      sections: [{ kind: "hero", heading: title, body: "Call (313) 884-0142.", claims: [] }],
    });
    for (const spec of plan.pages) writeFileSync(join(dir, "pages", `${spec.path === "/" ? "home" : spec.path.slice(1)}.json`), JSON.stringify(page(spec.path, spec.title)));
    configure(dir);
    const result = await generateSite(
      BusinessFacts.parse({
        tenantId: "00000000-0000-0000-0000-000000000098",
        legalName: "Cap Test LLC",
        displayName: "Cap Test",
        phone: "(313) 884-0142",
        services,
        serviceArea: [],
      }),
      { tier: "foundation" },
    );
    expect(result.plan.pages.map((p) => p.path)).toEqual(["/", "/service-1", "/service-2", "/service-3", "/service-4", "/service-5"]);
    expect(result.pages.map((p) => p.path)).toEqual(["/", "/service-1", "/service-2", "/service-3", "/service-4", "/service-5"]);
  });

  it("picks the schema subtype from the service, not the pack alone", () => {
    expect(localBusinessType("trades_replacement", "Roof replacement")).toBe("RoofingContractor");
    expect(localBusinessType("trades_emergency", "Drain cleaning and plumbing")).toBe("Plumber");
    expect(localBusinessType("medical_dental", "Dental cleanings")).toBe("Dentist");
  });
});
