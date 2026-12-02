import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BusinessFacts,
  PRACTICE_AREAS,
  ROUTING_ONLY_FACT_KEYS,
  withoutRoutingFacts,
  type ClaimsContract,
  type ProofFeed,
  type SitePage,
  type SitePlan,
} from "@/lib/schemas/site";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { generateSite } from "@/lib/pipeline/run";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import { THEME_IDS } from "@/lib/design/themes";
import { derivePresentation } from "@/lib/design/derive";
import { leadFormFor } from "@/lib/industry/packs";
import { theme as getTheme } from "@/lib/design/themes";
import { JUMP_CLEARANCE_CSS, renderSite, stripCssComments } from "./html";
import { leadFormCss } from "./lead-form";

/**
 * ADR-0027: the facts digest leaves out routing-only keys because no page
 * renders them. Prompts and the gate are tested against that list
 * elsewhere; this is the renderer's side. Every fixture, rendered with and
 * without each routing-only key at each of its values, must give the same
 * bytes on every page, in all five themes, banner on and off, under both
 * claims contracts (contract 2 reads more of the record, ADR-0026).
 *
 * One routed difference is allowed, and only one: for `professional_b2b`
 * the practice area decides whether the quote form is drawn at all (LF4,
 * ADR-0028, through `leadFormFor`), because law, insurance and financial
 * advice take no intake yet. There, the page must be the same bytes once the
 * form and its rules are taken out, and the form must be present exactly when
 * the pack resolves one for that area. The area itself is never stated.
 *
 * The full cross product, not a sample: it is a few thousand string renders
 * and runs in seconds. A key added to ROUTING_ONLY_FACT_KEYS without values
 * here fails to compile, so the list cannot outgrow the test.
 */

type RoutingKey = (typeof ROUTING_ONLY_FACT_KEYS)[number];
const ROUTING_VALUES: { [K in RoutingKey]: readonly NonNullable<BusinessFacts[K]>[] } = {
  practiceArea: PRACTICE_AREAS,
};

const FIXTURE_DIR = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__");
const FIXTURES = readdirSync(FIXTURE_DIR).filter((f) => statSync(join(FIXTURE_DIR, f)).isDirectory()).sort();
const CONTRACTS: readonly ClaimsContract[] = [1, 2];

interface Generated {
  facts: BusinessFacts;
  plan: SitePlan;
  pages: SitePage[];
  proof?: ProofFeed;
}
const generated = new Map<string, Generated>();

beforeAll(async () => {
  for (const fixture of FIXTURES) {
    const dir = join(FIXTURE_DIR, fixture);
    setProviders({
      models: fakeModelProvider(dir),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")) as unknown);
    const proof = existsSync(join(dir, "proof.json")) ? loadFixtureProof(dir) : undefined;
    const result = await generateSite(facts, { ...(proof ? { proof } : {}), surface: "preview" });
    generated.set(fixture, { facts, plan: result.plan, pages: result.pages, ...(proof ? { proof } : {}) });
  }
}, 60_000);

/** The page with the quote form and its rules taken out: what may differ when an area routes the form. */
function withoutLeadForm(html: string, theme: (typeof THEME_IDS)[number]): string {
  return html.replace(/<form class="nl-lead"[\s\S]*?<\/form>/, "").replace(stripCssComments(leadFormCss(getTheme(theme))), "").replace(JUMP_CLEARANCE_CSS, "");
}

function renderAll(fixture: string, g: Generated, facts: BusinessFacts, theme: (typeof THEME_IDS)[number], previewBanner: boolean, claimsContract: ClaimsContract): string[] {
  const plan = { ...g.plan, theme };
  const presentation = derivePresentation(fixture, theme, plan.pack);
  return g.pages.map((page) =>
    renderSite({
      facts,
      plan,
      pages: g.pages,
      activePath: page.path,
      siteUrl: `https://${fixture}.customerready.app`,
      controlUrl: "https://control.example",
      previewBanner,
      presentation,
      claimsContract,
      ...(g.proof ? { proof: g.proof } : {}),
    }),
  );
}

describe("routing-only facts never reach a page (ADR-0027)", () => {
  it("covers the three served samples, the six test samples, vandenberg and bare-listing", () => {
    expect(FIXTURES).toHaveLength(11);
    expect(FIXTURES).toEqual(
      expect.arrayContaining(["vandenberg-roofing", "bare-listing", "tessaloma-plumbing", "cobbanridge-roofing", "halvernook-heating-cooling"]),
    );
  });

  it.each(FIXTURES)("%s renders byte-identical with and without every routing-only key value", (fixture) => {
    const g = generated.get(fixture)!;
    const without = withoutRoutingFacts(g.facts);
    for (const key of ROUTING_ONLY_FACT_KEYS) expect(without).not.toHaveProperty(key);

    let compared = 0;
    for (const theme of THEME_IDS) {
      for (const banner of [true, false]) {
        for (const contract of CONTRACTS) {
          const base = renderAll(fixture, g, without, theme, banner, contract);
          for (const key of ROUTING_ONLY_FACT_KEYS) {
            for (const value of ROUTING_VALUES[key]) {
              const withKey = BusinessFacts.parse({ ...without, [key]: value });
              expect(withKey[key]).toBe(value);
              const html = renderAll(fixture, g, withKey, theme, banner, contract);
              const routed = g.plan.pack === "professional_b2b" && key === "practiceArea";
              const formExpected = leadFormFor(g.plan.pack, { practiceArea: value }) !== null;
              for (let i = 0; i < html.length; i++) {
                const page = `${fixture} ${g.pages[i]!.path} ${theme} banner=${banner} contract=${contract}: ${key}=${value}`;
                if (html[i] !== base[i]) {
                  if (!routed || withoutLeadForm(html[i]!, theme) !== withoutLeadForm(base[i]!, theme)) {
                    throw new Error(`${page} changed the HTML`);
                  }
                }
                if (routed && !formExpected && html[i]!.includes('<form class="nl-lead"')) throw new Error(`${page} drew a form the area holds`);
                compared += 1;
              }
            }
          }
        }
      }
    }
    const values = ROUTING_ONLY_FACT_KEYS.reduce((n, key) => n + ROUTING_VALUES[key].length, 0);
    expect(compared).toBe(THEME_IDS.length * 2 * CONTRACTS.length * values * g.pages.length);
  });
});
