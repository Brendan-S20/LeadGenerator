import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadOpsCommandView } from "@/app/_lib/ops/command-service";
import { listSubscriptions, type SubscriptionRow } from "@/app/_lib/ops/subscriptions";
import { CommandServiceOps } from "@/app/control/ops/command/view";
import { activePlan, builtServed, ownerSuppliedProof, stubSource, vandenbergFacts, vandenbergProof } from "@/app/_lib/publish/testing";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { fakeCommandService } from "@/lib/providers/db/command-service-fake";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import { pageCapViolations, townPagesOf } from "@/lib/seo";
import { buildLandingPage, createLandingPage, landingCapViolations, landingDocument, landingPathFor, renderLanding } from "./landing";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { renderFromInputs } from "@/app/_lib/sites/render";
import { commandServiceOn } from "./store";

/**
 * Issue #70, acceptance 2: a landing page renders at its path, is absent from
 * the menu and the sitemap, is held to the page cap, passes the same QA
 * gate, and carries noindex by default. The site is the vandenberg fixture
 * replay with owner-supplied reviews, which passes the publish gate.
 */

vi.mock("@/app/_lib/ops/subscriptions", () => ({ listSubscriptions: vi.fn(async () => []) }));
const listed = vi.mocked(listSubscriptions);

const SLUG = "alpha-roofing";
const AT = new Date("2026-11-02T15:00:00.000Z");
const PATH = "/go/roof-repair-st-clair-shores";

let record: ProspectRecord;
let served: ServedSite;

beforeAll(async () => {
  record = { slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  served = await builtServed(SLUG, record);
}, 60_000);

function table() {
  return fakeCommandService({ tenantOrThrow: (_op, s) => ({ id: s }), tenantBySlug: (s) => ({ id: s }), slugOf: (id) => id }).commandService;
}

const command = async (slug: string) => activePlan(slug, { tier: "command" });

describe("landing page paths", () => {
  it("are /go/<service>-<area>, lowercase, and cut at a word to fit", () => {
    expect(landingPathFor("Roof repair", "St. Clair Shores")).toBe(PATH);
    expect(landingPathFor("Gutters & Siding", "Roseville")).toBe("/go/gutters-and-siding-roseville");
    const long = landingPathFor("Emergency storm damage roof tarping and repair", "Grosse Pointe Woods north end");
    expect(long!.length).toBeLessThanOrEqual(84);
    expect(long).toMatch(/^\/go\/[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(landingPathFor("!!!", "???")).toBeNull();
  });
});

describe("building the page", () => {
  it("takes the service page's gated sections and names the service and the area, both from the facts", () => {
    const built = buildLandingPage(served.inputs!, record.facts, { path: PATH, serviceName: "Roof repair", areaName: "St. Clair Shores" });
    if (!built.ok) throw new Error(built.reason);
    const source = served.inputs!.pages.find((p) => p.path === "/roof-repair")!;
    expect(built.page.sections).toEqual(source.sections);
    expect(built.page.title).toBe("Roof repair in St. Clair Shores | Vandenberg Roofing");
    expect(built.page.metaDescription).toBe(source.metaDescription);
  });

  it("refuses a service or an area that is not on record, and a path the site already uses", () => {
    const inputs = served.inputs!;
    expect(buildLandingPage(inputs, record.facts, { path: "/go/chimneys-roseville", serviceName: "Chimneys", areaName: "Roseville" })).toEqual({ ok: false, reason: "no_service" });
    expect(buildLandingPage(inputs, record.facts, { path: "/go/roof-repair-detroit", serviceName: "Roof repair", areaName: "Detroit" })).toEqual({ ok: false, reason: "no_area" });
    expect(buildLandingPage(inputs, record.facts, { path: "/roof-repair", serviceName: "Roof repair", areaName: "Roseville" })).toEqual({ ok: false, reason: "bad_path" });
  });
});

describe("rendering and the gate", () => {
  it("renders at its path, passes the publish gate, and no menu links to it", async () => {
    const rendered = await renderLanding(SLUG, { path: PATH, serviceName: "Roof repair", areaName: "St. Clair Shores" }, "publish", stubSource({ record, served }));
    if (!rendered.ok) throw new Error(`${rendered.reason} ${rendered.rules?.join(",") ?? ""}`);
    expect(rendered.html).toContain("<title>Roof repair in St. Clair Shores | Vandenberg Roofing</title>");
    expect(rendered.html).toContain(`<link rel="canonical" href="${served.inputs!.siteUrl}${PATH}">`);
    // The menu is the plan's page list. The landing page is not in it, so no page links to it.
    expect(rendered.site.inputs.plan.pages.map((p) => p.path)).not.toContain(PATH);
    for (const html of Object.values(rendered.site.pages)) expect(html).not.toContain(`href="${PATH}"`);
    // Every other page renders exactly as it does without the landing page.
    const plain = await renderLanding(SLUG, { path: "/go/gutters-roseville", serviceName: "Gutters", areaName: "Roseville" }, "publish", stubSource({ record, served }));
    if (!plain.ok) throw new Error(`${plain.reason} ${plain.rules?.join(",") ?? ""}`);
    expect(plain.site.pages["/roof-repair"]).toBe(rendered.site.pages["/roof-repair"]);
  });

  it("is refused when the gate blocks: a version whose facts moved on, and a site with invented reviews", async () => {
    const moved = { ...record, facts: { ...record.facts, phone: "(313) 555-0199" } };
    expect(await renderLanding(SLUG, { path: PATH, serviceName: "Roof repair", areaName: "St. Clair Shores" }, "publish", stubSource({ record: moved, served }))).toEqual({
      ok: false,
      reason: "facts_changed",
    });
    const invented = { ...record, proof: vandenbergProof() };
    const inventedServed = await builtServed(SLUG, invented);
    const blocked = await renderLanding(SLUG, { path: PATH, serviceName: "Roof repair", areaName: "St. Clair Shores" }, "publish", stubSource({ record: invented, served: inventedServed }));
    expect(blocked.ok).toBe(false);
    expect(!blocked.ok && blocked.reason).toBe("qa_blocked");
  }, 60_000);
});

describe("the page cap", () => {
  it("checks landing pages beside the site's own, at the tenant's tier", () => {
    const inputs = served.inputs!;
    const landings = record.facts.serviceArea.map((area) => ({ path: landingPathFor("Roof repair", area)!, serviceName: "Roof repair", areaName: area }));
    // Foundation's 5 service pages: the site's own service pages plus six more is past it.
    expect(landingCapViolations(inputs, record.facts, landings, "foundation").length).toBeGreaterThan(0);
    // Command's 15: the same set fits.
    expect(landingCapViolations(inputs, record.facts, landings, "command")).toEqual([]);
    const many = Array.from({ length: 16 }, (_, i) => ({ path: `/go/roof-repair-${i}`, serviceName: "Roof repair", areaName: "Roseville" }));
    // Issue #497: on Command they take no service slots, however many there are.
    expect(landingCapViolations(inputs, record.facts, many, "command")).toEqual([]);
  });
});

describe("town pages and landing pages on Command (issue #493)", () => {
  // Sixteen towns: fifteen get a page, the sixteenth is past Command's cap. Made-up evidence, worded differently per town.
  const extra = ["Fraser", "Clinton Township", "Warren", "Center Line", "Sterling Heights", "Utica", "Mount Clemens", "Harrison Township", "Hamtramck", "Ferndale"];
  const words = ["maple", "cedar", "birch", "walnut", "spruce", "willow", "poplar", "hickory", "linden", "aspen", "alder", "laurel", "juniper", "sycamore", "chestnut"];
  // The fixture's own slug: the publish gate refuses fixture copy under any other (#439).
  const FIXTURE_SLUG = "vandenberg-roofing";
  let full: ProspectRecord;
  let built: ServedSite;
  let towns: string[];

  beforeAll(async () => {
    const base = vandenbergFacts();
    towns = [...base.serviceArea, ...extra];
    const townEvidence = towns.slice(0, 15).map((town, i) =>
      townEntry(town, {
        job: `We put a new roof on a house by the ${words[i]} tree. We hauled the old one off.`,
        detail: `Roofs by the ${words[i]} trees get full of leaves. We check each gutter.`,
        review: { author: "Dana K.", body: `They came on time and raked up the ${words[i]} leaves before they left.`, rating: 5 },
      }),
    );
    full = { slug: FIXTURE_SLUG, facts: { ...base, serviceArea: towns, townEvidence }, proof: ownerSuppliedProof() };
    // Built on Command, so all fifteen towns with evidence get their page.
    built = await builtServed(FIXTURE_SLUG, full, "v1", "command");
  }, 60_000);

  it("serves every landing page beside fifteen town pages", async () => {
    expect(townPagesOf(built.inputs!.pages, full.facts)).toHaveLength(15);
    const t = table();
    const deps = { enabled: true, table: t, subscription: command, source: stubSource({ record: full, served: built }) };
    const paths: string[] = [];
    for (const areaName of towns.slice(0, 3)) {
      const made = await createLandingPage(FIXTURE_SLUG, { serviceName: "Roof repair", areaName, requestNote: "Ads", by: "ops:1", at: AT }, deps);
      if (!made.ok) throw new Error(`${made.reason} ${made.rules?.join(",") ?? ""}`);
      paths.push(made.landing.path);
    }
    for (const path of paths) {
      for (const surface of ["preview", "publish"] as const) expect(await landingDocument(FIXTURE_SLUG, path, surface, deps)).toContain("Roof repair in ");
    }
  }, 60_000);

  it("stops only the landing page whose town moved past the cap, and the ops list says so (issue #500)", async () => {
    const t = table();
    const state = { record: full, served: built };
    const deps = { enabled: true, table: t, subscription: command, source: stubSource(state) };
    const paths: string[] = [];
    for (const areaName of towns.slice(0, 3)) {
      const made = await createLandingPage(FIXTURE_SLUG, { serviceName: "Roof repair", areaName, requestNote: "Ads", by: "ops:1", at: AT }, deps);
      if (!made.ok) throw new Error(`${made.reason} ${made.rules?.join(",") ?? ""}`);
      paths.push(made.landing.path);
    }
    // The owner swaps the third town with the sixteenth, and the site is rebuilt.
    const serviceArea = [...towns];
    [serviceArea[2], serviceArea[15]] = [serviceArea[15]!, serviceArea[2]!];
    state.record = { ...full, facts: { ...full.facts, serviceArea } };
    state.served = await builtServed(FIXTURE_SLUG, state.record, "v2", "command");
    for (const surface of ["preview", "publish"] as const) {
      expect(await landingDocument(FIXTURE_SLUG, paths[0]!, surface, deps)).toContain("Roof repair in ");
      expect(await landingDocument(FIXTURE_SLUG, paths[1]!, surface, deps)).toContain("Roof repair in ");
      expect(await landingDocument(FIXTURE_SLUG, paths[2]!, surface, deps)).toBeNull();
    }
    // Making a new page is as strict as before.
    expect(await createLandingPage(FIXTURE_SLUG, { serviceName: "Gutters", areaName: towns[0]!, requestNote: "Ads", by: "ops:1", at: AT }, deps)).toEqual({ ok: false, reason: "cap" });

    listed.mockResolvedValue([{ slug: FIXTURE_SLUG, state: "active", tier: "command" } as SubscriptionRow]);
    const view = await loadOpsCommandView(t, AT, deps.source);
    expect(view.landings.map((l) => [l.path, l.capRefusal])).toEqual([
      [paths[0], null],
      [paths[1], null],
      [paths[2], "town past the cap"],
    ]);
    const html = renderToStaticMarkup(createElement(CommandServiceOps, { view, write: false, csrf: null }));
    expect(html.split("Not serving: ")).toHaveLength(2);
    expect(html).toContain("Not serving: town past the cap");
  }, 90_000);

  it("still holds the town cap: a sixteenth town page and a landing page past the fifteenth town are refused", () => {
    const sixteenth = { path: "/areas/ferndale", title: "Ferndale | Vandenberg Roofing" };
    expect(pageCapViolations([...built.inputs!.pages, sixteenth], full.facts, "command").map((v) => [v.kind, v.path])).toEqual([
      ["town", "/areas/ferndale"],
      ["town", "*"],
    ]);
    const past = { path: "/go/roof-repair-ferndale", serviceName: "Roof repair", areaName: "Ferndale" };
    expect(landingCapViolations(built.inputs!, full.facts, [past], "command").map((v) => [v.kind, v.path])).toEqual([["town", "/go/roof-repair-ferndale"]]);
  });
});

describe("service pages and landing pages on Command (issue #497)", () => {
  const FIXTURE_SLUG = "vandenberg-roofing";
  // With the fixture's four, fifteen services. The sixteenth is past Command's cap.
  const added = ["Skylights", "Chimney flashing", "Attic fans", "Soffit", "Fascia", "Downspouts", "Roof vents", "Ice dams", "Tarping", "Metal panels", "Flat membranes"];
  const sixteenth = "Decking";
  let full: ProspectRecord;
  let built: ServedSite;

  const factsWith = (extra: readonly string[]) => ({ ...vandenbergFacts(), services: [...vandenbergFacts().services, ...extra.map((name) => ({ name }))] });

  /** A further service page, worded as the site's repair page. */
  const pageFor = (name: string) => ({
    ...served.inputs!.pages.find((p) => p.path === "/roof-repair")!,
    path: `/${name.toLowerCase().replace(/ /g, "-")}`,
    title: `${name} | Vandenberg Roofing`,
    metaDescription: `${name} from Vandenberg Roofing. Call to ask about it.`,
  });

  const serviceTotal = (pages: ServedSite["inputs"], facts: ProspectRecord["facts"]) =>
    pageCapViolations(pages!.pages, facts, "foundation").find((v) => v.kind === "service" && v.path === "*")!.matched.length;

  beforeAll(() => {
    const facts = factsWith(added);
    // The replay's three service pages (gutters and siding share one), one per added service, and a second repair page: fifteen.
    const pages = [...served.inputs!.pages, ...added.map(pageFor), pageFor("Small roof repair")];
    const inputs = { ...served.inputs!, pages, tier: "command" as const, factsSha256: factsDigest(facts) };
    full = { slug: FIXTURE_SLUG, facts, proof: ownerSuppliedProof() };
    built = { ...served, inputs, pages: renderFromInputs(inputs, { facts, proof: full.proof! }) };
  });

  it("serves every landing page beside fifteen service pages", async () => {
    expect(serviceTotal(built.inputs, full.facts)).toBe(15);
    const deps = { enabled: true, table: table(), subscription: command, source: stubSource({ record: full, served: built }) };
    const paths: string[] = [];
    for (const [serviceName, areaName] of [["Roof repair", "St. Clair Shores"], ["Gutters", "Roseville"]] as const) {
      const made = await createLandingPage(FIXTURE_SLUG, { serviceName, areaName, requestNote: "Ads", by: "ops:1", at: AT }, deps);
      if (!made.ok) throw new Error(`${made.reason} ${made.rules?.join(",") ?? ""}`);
      paths.push(made.landing.path);
    }
    for (const path of paths) {
      for (const surface of ["preview", "publish"] as const) expect(await landingDocument(FIXTURE_SLUG, path, surface, deps)).toContain(" in ");
    }
  }, 60_000);

  it("stops only the landing page whose service moved past the cap (issue #500)", async () => {
    const t = table();
    const state = { record: full, served: built };
    const deps = { enabled: true, table: t, subscription: command, source: stubSource(state) };
    for (const [serviceName, areaName] of [["Roof repair", "St. Clair Shores"], ["Gutters", "Roseville"], ["Skylights", "Roseville"]] as const) {
      const made = await createLandingPage(FIXTURE_SLUG, { serviceName, areaName, requestNote: "Ads", by: "ops:1", at: AT }, deps);
      if (!made.ok) throw new Error(`${made.reason} ${made.rules?.join(",") ?? ""}`);
    }
    // Gutters moves to sixteenth. Its shared page stays, because siding is still within the cap.
    const ordered = factsWith([...added, sixteenth]);
    const gutters = ordered.services.find((s) => s.name === "Gutters")!;
    const facts = { ...ordered, services: [...ordered.services.filter((s) => s !== gutters), gutters] };
    const inputs = { ...built.inputs!, factsSha256: factsDigest(facts) };
    state.record = { ...full, facts };
    state.served = { ...built, inputs, pages: renderFromInputs(inputs, { facts, proof: full.proof! }) };
    const rows = await t.listLandingPages(FIXTURE_SLUG);
    for (const surface of ["preview", "publish"] as const) {
      const served = await Promise.all(rows.map(async (r) => [r.serviceName, (await landingDocument(FIXTURE_SLUG, r.path, surface, deps)) !== null]));
      expect(served).toEqual([["Roof repair", true], ["Gutters", false], ["Skylights", true]]);
    }
    listed.mockResolvedValue([{ slug: FIXTURE_SLUG, state: "active", tier: "command" } as SubscriptionRow]);
    const view = await loadOpsCommandView(t, AT, deps.source);
    expect(view.landings.map((l) => l.capRefusal)).toEqual([null, "service past the cap", null]);
  }, 60_000);

  it("still holds the service cap: a sixteenth service page and a landing page for a sixteenth service are refused", () => {
    const facts = factsWith([...added, sixteenth]);
    const over = [...built.inputs!.pages, pageFor(sixteenth)];
    expect(pageCapViolations(over, facts, "command").map((v) => [v.kind, v.path])).toEqual([
      ["service", "/decking"],
      ["service", "*"],
    ]);
    const past = { path: landingPathFor(sixteenth, "Roseville")!, serviceName: sixteenth, areaName: "Roseville" };
    expect(landingCapViolations(built.inputs!, facts, [past], "command").map((v) => [v.kind, v.path])).toEqual([["service", past.path]]);
  });

  it("a planner's /go/ page on Foundation is still reserved", () => {
    const planner = { path: "/go/roof-repair-roseville", title: "Roof repair in Roseville" };
    const found = pageCapViolations([planner], vandenbergFacts(), "foundation", new Set([planner.path]));
    expect(found.map((v) => [v.kind, v.path])).toContainEqual(["reserved", planner.path]);
  });
});

describe("serving", () => {
  const deps = (t: ReturnType<typeof table>, enabled = true) => ({ enabled, table: t, subscription: command, source: stubSource({ record, served }) });

  it("an operator makes one on a Command plan, and it serves at its path only while the flag is on", async () => {
    const t = table();
    const made = await createLandingPage(SLUG, { serviceName: "Roof repair", areaName: "St. Clair Shores", requestNote: "Spring ads", by: "ops:1", at: AT }, deps(t, false));
    if (!made.ok) throw new Error(made.reason);
    expect(made.landing.path).toBe(PATH);
    expect(await landingDocument(SLUG, PATH, "publish", deps(t, false))).toBeNull();
    const html = await landingDocument(SLUG, PATH, "publish", deps(t));
    expect(html).toContain("Roof repair in St. Clair Shores");
    expect(await landingDocument(SLUG, "/go/gutters-roseville", "publish", deps(t))).toBeNull();
    expect(await landingDocument(SLUG, "/roof-repair", "publish", deps(t))).toBeNull();
    expect((await createLandingPage(SLUG, { serviceName: "Roof repair", areaName: "St. Clair Shores", requestNote: "Again", by: "ops:1", at: AT }, deps(t))).ok).toBe(false);
    await t.retireLandingPage(SLUG, made.landing.id, AT);
    expect(await landingDocument(SLUG, PATH, "publish", deps(t))).toBeNull();
  });

  it("the default switch is commandServiceOn, which also waits on the support inbox being live (on since #134)", async () => {
    const t = table();
    await t.addLandingPage(SLUG, { path: PATH, serviceName: "Roof repair", areaName: "St. Clair Shores", requestNote: "x", by: "ops:1", at: AT });
    const { enabled: _on, ...withDefault } = deps(t);
    expect(commandServiceOn()).toBe(true);
    expect(commandServiceOn(true, false)).toBe(false);
    expect(await landingDocument(SLUG, PATH, "publish", withDefault)).toContain("Roof repair in St. Clair Shores");
    expect(await landingDocument(SLUG, PATH, "publish", { ...withDefault, enabled: commandServiceOn(true, false) })).toBeNull();
  });

  it("keeps serving when the live landing pages outnumber the service page cap (#497)", async () => {
    const t = table();
    // Rows written straight to the table, until landing pages plus the site's own service pages are past 15.
    for (const area of record.facts.serviceArea) {
      await t.addLandingPage(SLUG, { path: landingPathFor("Roof repair", area)!, serviceName: "Roof repair", areaName: area, requestNote: "x", by: "ops:1", at: AT });
    }
    const commandPlan = { ...deps(t), subscription: async (s: string) => activePlan(s, { tier: "command" }) };
    expect(await landingDocument(SLUG, PATH, "publish", commandPlan)).not.toBeNull();
    for (let i = 0; i < 9; i++) {
      await t.addLandingPage(SLUG, { path: `/go/roof-repair-roseville-${i}`, serviceName: "Roof repair", areaName: "Roseville", requestNote: "x", by: "ops:1", at: AT });
    }
    expect(await landingDocument(SLUG, PATH, "publish", commandPlan)).not.toBeNull();
  });

  it("is Command only: a Growth plan cannot have one made or served", async () => {
    const t = table();
    const growth = { ...deps(t), subscription: async (s: string) => activePlan(s, { tier: "growth" }) };
    expect(await createLandingPage(SLUG, { serviceName: "Roof repair", areaName: "Roseville", requestNote: "x", by: "ops:1", at: AT }, growth)).toEqual({ ok: false, reason: "not_command" });
    await t.addLandingPage(SLUG, { path: "/go/roof-repair-roseville", serviceName: "Roof repair", areaName: "Roseville", requestNote: "x", by: "ops:1", at: AT });
    expect(await landingDocument(SLUG, "/go/roof-repair-roseville", "publish", growth)).toBeNull();
  });
});
