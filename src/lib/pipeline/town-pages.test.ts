import { describe, expect, it, beforeEach } from "vitest";
import { BusinessFacts, type TownEvidence } from "@/lib/schemas/site";
import { cityPageGateFailures, pageCapViolations } from "@/lib/seo";
import { usableTownEvidence } from "@/lib/seo/town-evidence";
import { forModel } from "@/lib/schemas/site";
import { useFixtureModels, ownerSuppliedProof, vandenbergFacts } from "@/app/_lib/publish/testing";
import { townEntry } from "./town-pages.fixture";
import { composeTownPages } from "./town-pages";
import { generateSite } from "./run";

/**
 * Issue #487: town pages are built from the owner's per-town evidence and
 * from nothing else. INV-15: the city page gate is fed, never loosened.
 */

const withEvidence = (...entries: TownEvidence[]): BusinessFacts => BusinessFacts.parse({ ...vandenbergFacts(), townEvidence: entries });

describe("composing town pages", () => {
  const facts = withEvidence(townEntry("Harper Woods"), townEntry("Grosse Pointe"));

  it("builds one page per town with evidence, in the owner's service area order", () => {
    const out = composeTownPages(facts, "growth", "trades_replacement");
    expect(out.leftOut).toEqual([]);
    expect(out.pages.map((p) => p.path)).toEqual(["/areas/grosse-pointe", "/areas/harper-woods"]);
    expect(cityPageGateFailures(out.pages, facts)).toEqual([]);
  });

  it("stops at the tier's town cap, counted down the service area", () => {
    // Harper Woods is fourth in the service area: past Foundation's three.
    expect(composeTownPages(facts, "foundation", "trades_replacement").pages.map((p) => p.path)).toEqual(["/areas/grosse-pointe"]);
    expect(composeTownPages(facts, undefined, "trades_replacement").pages).toHaveLength(1);
  });

  it("builds nothing for a town outside the service area, or with no entry", () => {
    expect(composeTownPages(withEvidence(townEntry("Detroit")), "command", "trades_replacement").pages).toEqual([]);
    expect(composeTownPages(vandenbergFacts(), "command", "trades_replacement").pages).toEqual([]);
  });

  it("is still blocked by the gate without the evidence on record, or without it on the page", () => {
    const [page] = composeTownPages(facts, "growth", "trades_replacement").pages;
    // Same page, no record behind it.
    expect(cityPageGateFailures([page!], vandenbergFacts())[0]?.missing).toHaveLength(3);
    // Record behind it, but the page carries none of it: a template with a town name.
    const template = { ...page!, sections: page!.sections.filter((s) => s.kind === "hero") };
    expect(cityPageGateFailures([template], facts)[0]?.missing).toHaveLength(3);
    // The evidence does not carry to another address for the same town.
    expect(cityPageGateFailures([{ ...page!, path: "/grosse-pointe" }], facts)[0]?.missing).toHaveLength(3);
  });

  it("refuses thin entries and one town's words copied onto another", () => {
    const thin = withEvidence(townEntry("Grosse Pointe", { job: "Fixed a roof." }));
    expect(usableTownEvidence(thin, "Grosse Pointe")).toBeNull();
    expect(composeTownPages(thin, "growth", "trades_replacement").leftOut).toHaveLength(1);
    const copied = townEntry("Grosse Pointe");
    const swapped = withEvidence(copied, { ...townEntry("Harper Woods"), job: copied.job.replace("Grosse Pointe", "Harper Woods") });
    expect(composeTownPages(swapped, "growth", "trades_replacement").pages).toEqual([]);
  });

  it("leaves out only the town whose words the copy gate refuses", () => {
    const bad = withEvidence(townEntry("Grosse Pointe"), townEntry("Harper Woods", { job: "We finished 900 roofs on these Harper Woods streets and every single one was free of charge." }));
    const out = composeTownPages(bad, "growth", "trades_replacement");
    expect(out.pages.map((p) => p.path)).toEqual(["/areas/grosse-pointe"]);
    expect(out.leftOut.map((t) => t.town)).toEqual(["Harper Woods"]);
  });

  it("builds no town page for a made-up sample business, whatever evidence is on it (#487, fail closed)", () => {
    const sample = BusinessFacts.parse({ ...vandenbergFacts(), sample: true, townEvidence: [townEntry("Harper Woods")] });
    expect(composeTownPages(sample, "command", "trades_replacement")).toEqual({ pages: [], specs: [], leftOut: [] });
  });

  it("on a health-care site, names a patient by first name and last initial only, or leaves the town out", () => {
    const full = withEvidence(townEntry("Harper Woods", { review: { author: "Luis Martinez", body: "They walked me through every step and answered each question.", rating: 5 } }));
    const refused = composeTownPages(full, "growth", "medical_dental");
    expect(refused.pages).toEqual([]);
    expect(refused.leftOut.map((t) => t.town)).toEqual(["Harper Woods"]);
    const initial = withEvidence(townEntry("Harper Woods", { review: { author: "Luis M.", body: "They walked me through every step and answered each question.", rating: 5 } }));
    expect(composeTownPages(initial, "growth", "medical_dental").leftOut.map((t) => t.why)).not.toContain("Name a patient by first name and last initial only.");
  });

  it("never shows the model the evidence", () => {
    expect(forModel(facts)).not.toHaveProperty("townEvidence");
  });
});

/** Issue #524: the ops fact editor can store a town as "City, ST". */
describe('a service-area town stored as "City, ST"', () => {
  const base = vandenbergFacts();
  const area = (serviceArea: string[], townEvidence: TownEvidence[] = []) => BusinessFacts.parse({ ...base, serviceArea, townEvidence });

  it("refuses copy with only the bare town name swapped", () => {
    // Only the job repeats; the detail and review are each town's own.
    const job = (town: string) => `We took the old roof off a brick house in ${town} and rebuilt the chimney seals.`;
    const toledo = townEntry("Grosse Pointe", { job: job("Toledo") });
    const swapped = townEntry("Harper Woods", { job: job("Lima") });
    const facts = area(["Toledo, OH", "Lima, OH"], [{ ...toledo, town: "Toledo, OH" }, { ...swapped, town: "Lima, OH" }]);
    expect(usableTownEvidence(facts, "Toledo, OH")).toBeNull();
    expect(usableTownEvidence(facts, "Lima, OH")).toBeNull();
  });

  it("judges the /toledo and /roof-repair-toledo pages by the city page gate", () => {
    const pages = ["/toledo", "/roof-repair-toledo"].map((path) => ({ path, sections: [] }));
    expect(cityPageGateFailures(pages, area(["Toledo, OH"])).map((f) => [f.path, f.town])).toEqual([
      ["/toledo", "Toledo, OH"],
      ["/roof-repair-toledo", "Toledo, OH"],
    ]);
  });

  it("counts those pages toward the town cap", () => {
    const towns = ["Toledo, OH", "Lima, Ohio", "Troy, MI", "Gary, IN"];
    const pages = ["/gary"].map((path) => ({ path }));
    expect(pageCapViolations(pages, area(towns), "foundation").map((v) => [v.kind, v.path])).toEqual([["town", "/gary"]]);
  });
});

describe("a Growth build with town evidence", () => {
  beforeEach(() => useFixtureModels());

  it("passes the QA gate with the town page in the site, and no cap violation", async () => {
    const facts = withEvidence(townEntry("Harper Woods"));
    const result = await generateSite(facts, { proof: ownerSuppliedProof(), surface: "publish", tier: "growth" });
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result.pages.map((p) => p.path)).toContain("/areas/harper-woods");
    expect(result.plan.pages.map((p) => p.path)).toContain("/areas/harper-woods");
    expect(pageCapViolations(result.pages, facts, "growth")).toEqual([]);
  });

  it("makes one URL per evidenced town and no job-plus-town doorway (target map, Dec 10)", async () => {
    const facts = withEvidence(townEntry("Harper Woods"), townEntry("Grosse Pointe"));
    const result = await generateSite(facts, { proof: ownerSuppliedProof(), surface: "publish", tier: "growth" });
    const paths = result.pages.map((p) => p.path);
    const townPaths = paths.filter((p) => /harper-woods|grosse-pointe/.test(p));
    expect(townPaths.sort()).toEqual(["/areas/grosse-pointe", "/areas/harper-woods"]);
    expect(result.plan.pages.map((p) => p.path).filter((p) => /harper-woods|grosse-pointe/.test(p)).sort()).toEqual(townPaths);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("adds no town page when there is no evidence", async () => {
    const result = await generateSite(vandenbergFacts(), { proof: ownerSuppliedProof(), tier: "growth" });
    expect(result.pages).toHaveLength(6);
  });
});

describe("the per-plan town page caps (issue #487)", () => {
  const TOWNS = Array.from({ length: 20 }, (_, i) => `Testville ${String.fromCharCode(65 + i)}`);
  const JOBS = ["new roof on a brick house", "fixed a leak above a porch", "replaced flashing on a chimney", "put new gutters on a ranch", "sealed a skylight that dripped", "re-laid shingles after a storm", "added vents to a hot attic", "patched a low flat roof"];
  const DETAILS = ["Many homes here are old brick.", "Winter ice builds up on north slopes.", "Most roofs here face the lake wind.", "Tall trees drop leaves in every gutter.", "Houses here sit close and share walls.", "Hail comes through in late spring.", "Steep roofs need extra safety gear.", "Salt air wears metal flashing fast."];
  const CREW = ["amber","birch","cedar","dune","ember","fern","grove","harbor","iris","juniper","kestrel","linden","maple","nectar","olive","pine","quartz","river","sage","thistle"];
  const entry = (town: string, i: number): TownEvidence => ({
    town,
    job: `We ${JOBS[i % JOBS.length]} and cleaned up. The crew was ${CREW[i]} that week.`,
    detail: `${DETAILS[i % DETAILS.length]} Ask us about ${CREW[i]} homes.`,
    review: { author: `Pat ${String.fromCharCode(65 + i)}.`, body: `${CREW[i]} crew: they came on time, told me the price first, and left the yard clean.`, rating: 5 },
  });
  const facts = BusinessFacts.parse({ ...vandenbergFacts(), serviceArea: TOWNS, townEvidence: TOWNS.map(entry) });

  it.each([
    ["foundation", 3],
    ["growth", 8],
    ["command", 15],
  ])("%s builds at most %i town pages, the first ones in the service area, with no cap violation", (tier, cap) => {
    const out = composeTownPages(facts, tier, "trades_replacement");
    expect(out.leftOut).toEqual([]);
    expect(out.pages).toHaveLength(cap);
    expect(out.pages.map((p) => p.path)).toEqual(TOWNS.slice(0, cap).map((t) => `/areas/${t.toLowerCase().replace(/ /g, "-")}`));
    expect(pageCapViolations(out.pages.map((p) => ({ path: p.path, title: p.title })), facts, tier)).toEqual([]);
  });
});

describe("the city page gate with one piece of evidence missing (#487, INV-15)", () => {
  const facts = withEvidence(townEntry("Harper Woods"));
  const entry = townEntry("Harper Woods");
  const [full] = composeTownPages(facts, "growth", "trades_replacement").pages;
  const without = (drop: (s: NonNullable<typeof full>["sections"][number]) => boolean) => ({ ...full!, sections: full!.sections.filter((s) => !drop(s)) });

  it("passes the full page, so the three cases below fail for the missing piece alone", () => {
    expect(cityPageGateFailures([full!], facts)).toEqual([]);
  });

  it("blocks a page that does not carry the job, naming only the job", () => {
    const failures = cityPageGateFailures([without((s) => s.body === entry.job)], facts);
    expect(failures.map((f) => f.path)).toEqual(["/areas/harper-woods"]);
    expect(failures[0]!.missing).toEqual(["a real job done in this city, described"]);
  });

  it("blocks a page that does not carry the local detail, naming only the detail", () => {
    const failures = cityPageGateFailures([without((s) => s.body === entry.detail)], facts);
    expect(failures[0]?.missing).toEqual(["a service detail specific to this city"]);
  });

  it("blocks a page with no reviews section, naming only the review or photo", () => {
    const failures = cityPageGateFailures([without((s) => s.kind === "reviews")], facts);
    expect(failures[0]?.missing).toEqual(["a review or a photo from this city"]);
  });
});
