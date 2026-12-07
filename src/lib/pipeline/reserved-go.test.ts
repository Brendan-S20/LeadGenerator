import { describe, expect, it } from "vitest";
import { BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { pageCapViolations, townPagesOf } from "@/lib/seo";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { ownerSuppliedProof, stubSource, useFixtureModels, VANDENBERG, vandenbergFacts } from "@/app/_lib/publish/testing";
import { gatePublishable, pagesDigest } from "@/app/_lib/publish/pages";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import { renderFromInputs } from "@/app/_lib/sites/render";
import { townEntry } from "./town-pages.fixture";

/**
 * Issue #493: `/go/` belongs to Command's ad landing pages. A planner page
 * there is dropped from the plan, a stored one is refused, and neither is
 * ever off the town cap.
 */

const SLUG = "vandenberg-roofing";
const GO = "/go/grosse-pointe";
const words = ["maple", "cedar", "birch"];

const base = vandenbergFacts();
const facts = BusinessFacts.parse({
  ...base,
  townEvidence: base.serviceArea.slice(0, 3).map((town, i) =>
    townEntry(town, {
      job: `We put a new roof on a house by the ${words[i]} tree. We hauled the old one off.`,
      detail: `Roofs by the ${words[i]} trees get full of leaves. We check each gutter.`,
      review: { author: "Dana K.", body: `They came on time and raked up the ${words[i]} leaves before they left.`, rating: 5 },
    }),
  ),
});
const record = { slug: SLUG, facts, proof: ownerSuppliedProof() };

const goSpec = (plan: SitePlan) => ({ ...plan.pages.find((p) => p.path !== "/")!, path: GO, navLabel: "Grosse Pointe ads" });

/** The fixture's models, with a planner that also asks for a `/go/<town>` page. */
function plannerAsksForGo(): { asked: () => boolean } {
  useFixtureModels();
  const models = fakeModelProvider(VANDENBERG);
  let asked = false;
  setProviders({
    models: {
      ...models,
      structured: async <T>(call: Parameters<typeof models.structured<T>>[0]) => {
        const out = await models.structured(call);
        const value = out.value as Partial<SitePlan>;
        if (!value.pack || !value.pages) return out;
        asked = true;
        return { ...out, value: { ...value, pages: [...value.pages, goSpec(value as SitePlan)] } as T };
      },
    },
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  return { asked: () => asked };
}

async function build() {
  const built = await buildCandidate({ slug: SLUG, record, stockPort: null, channel: "fixture-replay", startedAt: new Date("2026-10-17T12:00:00.000Z"), tier: "foundation" });
  if (built.status !== "built") throw new Error(JSON.stringify(built).slice(0, 600));
  return built.site;
}

describe("/go/ on a Foundation site with three town pages", () => {
  it("drops a planner's /go/ page from the plan, the pages and the menu", async () => {
    const planner = plannerAsksForGo();
    const site = await build();
    expect(planner.asked()).toBe(true);
    expect(townPagesOf(site.inputs.pages, facts)).toHaveLength(3);
    expect(site.inputs.plan.pages.map((p) => p.path)).not.toContain(GO);
    expect(site.inputs.pages.map((p) => p.path)).not.toContain(GO);
    for (const html of Object.values(site.pages)) expect(html).not.toContain(GO);
  }, 60_000);

  it("refuses to publish one that is already in the site", async () => {
    useFixtureModels();
    const site = await build();
    const spec = goSpec(site.inputs.plan);
    const written: SitePage = { ...site.inputs.pages.find((p) => p.path !== "/" && !p.path.startsWith("/areas/"))!, path: GO, title: "Grosse Pointe roofs" };
    const inputs = { ...site.inputs, plan: { ...site.inputs.plan, pages: [...site.inputs.plan.pages, spec] }, pages: [...site.inputs.pages, written] };
    const pages = renderFromInputs(inputs, { facts, proof: record.proof });
    const publishable = { ref: "v1", channel: "api", inputs, record, pages, index: inputs.pages.map((p) => ({ path: p.path, title: p.title })), sha256: pagesDigest(pages) };
    const gate = await gatePublishable(SLUG, publishable, stubSource({ record, served: null }));
    expect(gate.passed).toBe(false);
    expect(gate.rules).toEqual(expect.arrayContaining([expect.stringContaining("reserved-path"), expect.stringContaining("town-page-cap")]));
  }, 60_000);

  it("exempts only the command-service's own landing paths, and only on Command", () => {
    const page = [{ path: GO, title: "Grosse Pointe" }];
    const kinds = (tier: string, landings?: ReadonlySet<string>) => pageCapViolations(page, facts, tier, landings).map((v) => v.kind);
    expect(kinds("command")).toEqual(["reserved"]);
    expect(kinds("foundation", new Set([GO]))).toEqual(["reserved"]);
    expect(kinds("command", new Set([GO]))).toEqual([]);
  });
});
