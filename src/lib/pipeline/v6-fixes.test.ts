import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, beforeEach } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { setProviders } from "@/lib/providers";
import type { ModelProvider } from "@/lib/providers/types";
import { renderSite } from "@/lib/render/html";
import { citesPopulated, populatedFields, runQaGate } from "./qa";
import { contactTarget, dropEmptyLicenceLines, ensureHomeContactAnchor, rewriteUnplannedLinks } from "./pre-gate";
import { applyRewrites, NUMBER_RULE, REPAIR_SYSTEM, repairTargets } from "./number-repair";
import { generateSite, spendOfError } from "./run";

/**
 * CR #66 v6 (cr-test-roofing, sites row 42b98b1e, 10 blockers): licence
 * citations, links to pages the plan never had, and off-record counts. The
 * record is the vandenberg-roofing fixture; the tenant's own licence shape,
 * `{"kind":"License","number":"TEST-000000"}`, is used where it matters.
 */

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const RAW = JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as Record<string, unknown>;
const factsWith = (licenses: unknown[]) => BusinessFacts.parse({ ...RAW, licenses });
const TENANT_LICENCE = { kind: "License", number: "TEST-000000" };
const homeJson = JSON.parse(readFileSync(join(FIXTURE, "pages", "home.json"), "utf8")) as Record<string, unknown> & { sections: Array<Record<string, unknown>> };

/** A home page whose hero carries one licence claim, cited as given. */
function licensedHome(sourceField: string): SitePage {
  const hero = { ...homeJson.sections[0]!, claims: [{ text: "License: TEST-000000", sourceField }] };
  return SitePage.parse({ ...homeJson, sections: [hero, ...homeJson.sections.slice(1)] });
}
/** Unsourced-claim findings about the planted licence claim (the fixture cites licenses elsewhere too). */
const unsourced = (pages: SitePage[], facts: BusinessFacts, surface: "preview" | "publish") =>
  runQaGate(pages, facts, "trades_replacement", undefined, surface).findings.filter(
    (f) => f.rule === "INV-9 unsourced-claim" && f.detail.includes("TEST-000000"),
  );

describe("(b) licence citations: the gate checks the record the writer was given", () => {
  it("the tenant's own licence, cited as licenses, passes on preview and on publish (both read the same record)", () => {
    const facts = factsWith([TENANT_LICENCE]);
    expect(unsourced([licensedHome("licenses")], facts, "preview")).toEqual([]);
    expect(unsourced([licensedHome("licenses")], facts, "publish")).toEqual([]);
  });

  it("a path into the populated field passes only when it resolves on the record", () => {
    const facts = factsWith([TENANT_LICENCE]);
    const known = populatedFields(facts);
    expect(citesPopulated(facts, known, "licenses[0].number")).toBe(true);
    expect(citesPopulated(facts, known, "licenses.0.number")).toBe(true);
    expect(citesPopulated(facts, known, "business_facts.licenses")).toBe(true);
    expect(citesPopulated(facts, known, "licenses[1].number")).toBe(false);
    expect(citesPopulated(facts, known, "licenses[0].expires")).toBe(false);
    expect(citesPopulated(facts, known, "license")).toBe(false);
    expect(citesPopulated(facts, known, "licenses]junk")).toBe(false);
    expect(unsourced([licensedHome("licenses[0].number")], facts, "preview")).toEqual([]);
    expect(unsourced([licensedHome("license")], facts, "preview")).toHaveLength(1);
  });

  it("the same citation with no licence on record still blocks, on publish and on preview", () => {
    const facts = factsWith([]);
    expect(unsourced([licensedHome("licenses")], facts, "publish")).toHaveLength(1);
    expect(unsourced([licensedHome("licenses")], facts, "preview")).toHaveLength(1);
  });

  it("a licence with an empty number: its line is dropped before the gate, and nothing is drawn for it", () => {
    for (const number of ["", "   "]) {
      const facts = factsWith([{ kind: "License", number }]);
      const { pages, dropped } = dropEmptyLicenceLines([licensedHome("licenses")], facts);
      expect(dropped).toContainEqual({ path: "/", text: "License: TEST-000000" });
      expect(pages[0]!.sections[0]!.claims).toEqual([]);
      // Every licence citation on the page went, and nothing else did.
      const cites = (ps: SitePage[]) => ps.flatMap((p) => p.sections.flatMap((x) => [...x.claims.map((c) => c.sourceField), ...x.signals.map((g) => g.sourceField)]));
      expect(cites(pages).filter((f) => f.startsWith("licenses"))).toEqual([]);
      expect(cites(pages)).toEqual(cites([licensedHome("licenses")]).filter((f) => !f.startsWith("licenses")));
      expect(unsourced(pages, facts, "preview")).toEqual([]);
    }
    // The renderer draws no placeholder: an empty or blank number renders exactly as no licence at all.
    const plan = SitePlan.parse(JSON.parse(readFileSync(join(FIXTURE, "plan.json"), "utf8")));
    const page = SitePage.parse(homeJson);
    const render = (facts: BusinessFacts) => renderSite({ facts, plan, pages: [page], activePath: "/", siteUrl: "https://example.test" });
    expect(render(factsWith([{ kind: "License", number: "   " }]))).toBe(render(factsWith([])));
    expect(render(factsWith([{ kind: "License", number: "" }]))).toBe(render(factsWith([])));
    expect(render(factsWith([TENANT_LICENCE]))).toContain("TEST-000000");
  });

  it("a licence line with a number on record is never stripped", () => {
    const facts = factsWith([TENANT_LICENCE]);
    const { pages, dropped } = dropEmptyLicenceLines([licensedHome("licenses")], facts);
    expect(dropped).toEqual([]);
    expect(pages[0]!.sections[0]!.claims).toEqual([{ text: "License: TEST-000000", sourceField: "licenses" }]);
  });
});

describe("(b) review fix: a template-owned citation in any form still raises ADR-0026 at contract 2", () => {
  // The record has a warranty and a founding year, so INV-9 alone would pass these.
  const facts = factsWith([TENANT_LICENCE]);
  const withClaim = (text: string, sourceField: string) => {
    const hero = { ...homeJson.sections[0]!, claims: [{ text, sourceField }] };
    return SitePage.parse({ ...homeJson, sections: [hero, ...homeJson.sections.slice(1)] });
  };
  const templateOwned = (page: SitePage) =>
    runQaGate([page], facts, "trades_replacement", undefined, "preview", undefined, 2).findings.filter(
      (f) => f.rule === "ADR-0026 template-owned-source" && f.where.startsWith("/ section[0]"),
    );

  for (const [text, field] of [
    ["Lifetime workmanship warranty on every roof", "business_facts.warranty"],
    ["Lifetime workmanship warranty on every roof", "business_facts.warranty.years"],
    ["Lifetime workmanship warranty on every roof", "warranty"],
    ["Family run for decades", "business_facts.yearFounded"],
    ["Family run for decades", "yearFounded"],
  ] as const) {
    it(`cites ${field}: blocks as ADR-0026 template-owned-source`, () => {
      expect(templateOwned(withClaim(text, field))).toHaveLength(1);
    });
  }

  it("a non-template field cited with the prefix is not template-owned", () => {
    expect(templateOwned(withClaim("License: TEST-000000", "business_facts.licenses"))).toEqual([]);
  });

  it("contract 1 is unchanged: the template-owned check does not apply", () => {
    const page = withClaim("Lifetime workmanship warranty on every roof", "business_facts.warranty");
    const findings = runQaGate([page], facts, "trades_replacement", undefined, "preview", undefined, 1).findings;
    expect(findings.some((f) => f.rule === "ADR-0026 template-owned-source")).toBe(false);
  });
});

describe("(a) links to pages the plan never had", () => {
  const action = (href: string) => ({ label: "Get My Estimate", href, kind: "form" as const });
  const page = (path: string, kinds: string[], hrefs: string[] = []) =>
    SitePage.parse({
      path,
      title: `Title ${path}`,
      metaDescription: "A meta description long enough to satisfy the fifty character minimum.",
      sections: kinds.map((kind, i) => ({ kind, heading: kind, actions: i === 0 ? hrefs.map(action) : [] })),
    });

  it("/contact and /estimate with no such page are rewritten to the home page's estimate anchor; the CTA stays", () => {
    const pages = [
      page("/", ["hero", "services", "cta"], ["/contact"]),
      page("/roof-replacement", ["hero", "faq"], ["/estimate", "tel:+13135550100"]),
      page("/roof-repair", ["hero"], ["#faq", "/roof-repair#faq"]),
      page("/storm-damage-inspection", ["hero"], ["/contact"]),
    ];
    const internal404 = (ps: SitePage[]) => runQaGate(ps, factsWith([TENANT_LICENCE]), "trades_replacement").findings.filter((f) => f.rule === "link internal-404");
    expect(internal404(pages)).toHaveLength(3);

    const { pages: fixed, rewritten } = rewriteUnplannedLinks(pages);
    expect(rewritten.map((r) => [r.path, r.from, r.to])).toEqual([
      ["/", "/contact", "/#cta"],
      ["/roof-replacement", "/estimate", "/#cta"],
      ["/storm-damage-inspection", "/contact", "/#cta"],
    ]);
    // Same number of actions, same labels; only the dead hrefs changed.
    expect(fixed[1]!.sections[0]!.actions.map((a) => [a.label, a.href])).toEqual([
      ["Get My Estimate", "/#cta"],
      ["Get My Estimate", "tel:+13135550100"],
    ]);
    // Anchor-only links and links to real pages are untouched.
    expect(fixed[2]).toEqual(pages[2]);
    // The gate's own internal-404 check is unchanged, and now finds nothing.
    expect(internal404(fixed)).toEqual([]);
  });

  it("a planned /contact page is the target; else the home contact section; else the home page", () => {
    expect(contactTarget([page("/", ["hero"]), page("/contact", ["contact"])])).toBe("/contact");
    expect(contactTarget([page("/", ["hero", "contact"])])).toBe("/#contact");
    expect(contactTarget([page("/", ["hero", "cta"])])).toBe("/#cta");
    expect(contactTarget([page("/", ["hero"])])).toBe("/");
    const { rewritten } = rewriteUnplannedLinks([page("/", ["hero"], ["/estimate"]), page("/contact", ["contact"])]);
    expect(rewritten[0]!.to).toBe("/contact");
  });

  it("the plan always gives the home page an estimate anchor, as a section, never a new page", () => {
    const plan = SitePlan.parse({
      tone: "plainspoken",
      theme: "ironwood",
      pack: "trades_replacement",
      pages: [
        { path: "/", title: "Home", navLabel: "Home", purpose: "x", sections: ["hero", "services"] },
        { path: "/roof-repair", title: "Repair", navLabel: "Repair", purpose: "x", sections: ["hero", "faq"] },
      ],
    });
    const anchored = ensureHomeContactAnchor(plan);
    expect(anchored.pages.map((p) => p.path)).toEqual(["/", "/roof-repair"]);
    expect(anchored.pages[0]!.sections).toEqual(["hero", "services", "cta"]);
    expect(anchored.pages[1]!.sections).toEqual(["hero", "faq"]);
    expect(ensureHomeContactAnchor(anchored)).toEqual(anchored);
  });
});

// --------------------------------------------------------------- (c) and (d)

const PLAN = JSON.parse(readFileSync(join(FIXTURE, "plan.json"), "utf8")) as { pages: Array<{ path: string }> };
const PAGES = new Map<string, Record<string, unknown> & { sections: Array<Record<string, unknown>> }>();
for (const file of readdirSync(join(FIXTURE, "pages"))) {
  if (!file.endsWith(".json") || file.includes("hallucinated")) continue;
  const raw = JSON.parse(readFileSync(join(FIXTURE, "pages", file), "utf8")) as Record<string, unknown> & { sections: Array<Record<string, unknown>>; path?: string };
  if (raw.path) PAGES.set(raw.path, raw);
}
const OFF_RECORD = "We finish three jobs a week.";

/**
 * The fixture replayed, with one off-record count planted in the home hero
 * (the v6 "Three jobs" shape), and the repair call answered by `repair`.
 */
function provider(repair: (sentences: string) => unknown, opts: { planCost?: number; throwOnWrite?: boolean } = {}) {
  const calls = { plan: 0, write: 0, repair: 0 };
  let cursor = 0;
  const models: ModelProvider = {
    async structured({ stage, system, user, parse }) {
      if (system === REPAIR_SYSTEM) {
        calls.repair += 1;
        return { value: parse(repair(user)), costUsd: 0.002, ms: 1 };
      }
      if (stage === "plan") {
        calls.plan += 1;
        cursor = 0;
        return { value: parse(PLAN), costUsd: opts.planCost ?? 0.01, ms: 1 };
      }
      calls.write += 1;
      if (opts.throwOnWrite) throw new Error("simulated provider outage after plan");
      const spec = PLAN.pages[cursor++]!;
      const page = structuredClone(PAGES.get(spec.path)!);
      if (spec.path === "/") page.sections[0]!.body = `${String(page.sections[0]!.body)} ${OFF_RECORD}`;
      return { value: parse(page), costUsd: 0.01, ms: 1 };
    },
  };
  return { models, calls };
}

function use(models: ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

const FACTS = BusinessFacts.parse(RAW);
const PROOF_FILE = join(FIXTURE, "proof.json");

describe("(c) one bounded repair pass for number-not-on-record", () => {
  beforeEach(() => undefined);

  it("the planted count is the only blocker, and repairTargets finds its exact sentence", async () => {
    const { models, calls } = provider(() => ({ rewrites: [{ original: OFF_RECORD, replacement: OFF_RECORD }] }));
    use(models);
    const result = await generateSite(FACTS, { proof: JSON.parse(readFileSync(PROOF_FILE, "utf8")) });
    // A no-op rewrite changes nothing: the run fails as before, after exactly one repair call.
    expect(calls.repair).toBe(1);
    expect(result.qa.passed).toBe(false);
    const blockers = result.qa.findings.filter((f) => f.severity === "blocker");
    expect(blockers.length).toBeGreaterThan(0);
    expect(blockers.every((f) => f.rule === NUMBER_RULE)).toBe(true);
    const log = result.qa.findings.find((f) => f.rule === "INV-9 number-repair")!;
    expect(log.severity).toBe("warning");
    expect(log.detail).toContain("no usable rewrite");
  });

  it("pass path: the flagged sentence is rewritten once, the gate runs again and passes, and the log says what changed", async () => {
    const { models, calls } = provider(() => ({ rewrites: [{ original: OFF_RECORD, replacement: "We finish jobs every week." }] }));
    use(models);
    const result = await generateSite(FACTS, { proof: JSON.parse(readFileSync(PROOF_FILE, "utf8")) });
    expect(calls.repair).toBe(1);
    expect(result.qa.passed).toBe(true);
    expect(result.qa.findings.some((f) => f.rule === NUMBER_RULE)).toBe(false);
    const home = result.pages.find((p) => p.path === "/")!;
    expect(home.sections[0]!.body).toContain("We finish jobs every week.");
    expect(home.sections[0]!.body).not.toContain("three jobs");
    // Nothing else moved: every other page, and every other home section, is
    // exactly what the same run produces when the repair changes nothing.
    const baseline = provider(() => ({ rewrites: [{ original: OFF_RECORD, replacement: OFF_RECORD }] }));
    use(baseline.models);
    const before = await generateSite(FACTS, { proof: JSON.parse(readFileSync(PROOF_FILE, "utf8")) });
    for (const p of result.pages.filter((x) => x.path !== "/")) expect(p).toEqual(before.pages.find((b) => b.path === p.path));
    const beforeHome = before.pages.find((p) => p.path === "/")!;
    expect(home.sections.slice(1)).toEqual(beforeHome.sections.slice(1));
    expect(home.sections[0]!.body).toBe(String(beforeHome.sections[0]!.body).replace(OFF_RECORD, "We finish jobs every week."));
    const log = result.qa.findings.find((f) => f.rule === "INV-9 number-repair")!;
    expect(log.detail).toContain("rewrote 1 of 1 sentences");
    expect(log.detail).toContain("passed");
    expect(log.detail).toContain(`"${OFF_RECORD}" became "We finish jobs every week."`);
    // The repair call's spend is counted.
    expect(result.costUsd).toBeCloseTo(0.01 + 0.01 * PLAN.pages.length + 0.002, 6);
  });

  it("fail path: a rewrite that still states an off-record number fails the run, with one pass only", async () => {
    const { models, calls } = provider(() => ({ rewrites: [{ original: OFF_RECORD, replacement: "We finish four jobs a week." }] }));
    use(models);
    const result = await generateSite(FACTS, { proof: JSON.parse(readFileSync(PROOF_FILE, "utf8")) });
    expect(calls.repair).toBe(1);
    expect(result.qa.passed).toBe(false);
    expect(result.qa.findings.some((f) => f.rule === NUMBER_RULE && f.detail.includes("four jobs"))).toBe(true);
    expect(result.qa.findings.find((f) => f.rule === "INV-9 number-repair")!.detail).toContain("still failed");
  });

  it("does not run when any other blocker is present, or when a sentence cannot be found exactly", () => {
    const page = SitePage.parse(homeJson);
    const number = { severity: "blocker" as const, rule: NUMBER_RULE, where: "/ section[0] (hero)", detail: '"three jobs" states a count of jobs ...' };
    expect(repairTargets([number, { severity: "blocker", rule: "link internal-404", where: "/", detail: "x" }], [page])).toBeNull();
    expect(repairTargets([number], [page])).toBeNull(); // the hero holds no such sentence
    expect(repairTargets([], [page])).toBeNull();
    expect(repairTargets([{ ...number, where: "nowhere" }], [page])).toBeNull();
  });

  it("a rewrite is applied only to a flagged sentence, at its own spot", () => {
    const page = SitePage.parse({ ...homeJson, sections: homeJson.sections.map((s, i) => (i === 0 ? { ...s, body: `${String(s.body)} ${OFF_RECORD}` } : s)) });
    const targets = repairTargets(
      [{ severity: "blocker", rule: NUMBER_RULE, where: "/ section[0] (hero)", detail: '"three jobs" states a count of jobs that the confirmed record does not hold.' }],
      [page],
    )!;
    expect(targets.map((t) => t.sentence)).toEqual([OFF_RECORD]);
    const { pages, applied } = applyRewrites([page], targets, {
      rewrites: [
        { original: OFF_RECORD, replacement: "We finish jobs every week." },
        { original: "Roofing on the east side since 1998", replacement: "Not asked about" },
      ],
    });
    expect(applied).toHaveLength(1);
    expect(pages[0]!.sections[0]!.heading).toBe("Roofing on the east side since 1998");
    expect(pages[0]!.sections.slice(1)).toEqual(page.sections.slice(1));
  });
});

describe("(d) a thrown run says what it spent", () => {
  it("the spend made before the throw rides on the error", async () => {
    const { models } = provider(() => ({ rewrites: [] }), { planCost: 0.03, throwOnWrite: true });
    use(models);
    const err = await generateSite(FACTS).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/simulated provider outage after plan/);
    expect(spendOfError(err)).toBeCloseTo(0.03, 6);
    // Not enumerable: it never prints with the error.
    expect(Object.keys(err as object)).not.toContain("generationSpendUsd");
  });
});
