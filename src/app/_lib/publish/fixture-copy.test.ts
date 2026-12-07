import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { BusinessFacts } from "@/lib/schemas/site";
import { readySamples } from "@/app/control/samples/_lib/build";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { buildFixtureCorpus, corpusJson } from "./fixture-copy-corpus";
import { FIXTURE_CORPUS, FIXTURE_COPY_RULE, FIXTURE_COPY_UNCHECKED_RULE, fixtureCopyCheck, type FixtureCorpus } from "./fixture-copy";
import { gatePublishable, readPublishable, type PublishableSite } from "./pages";
import { builtServed, ownerSuppliedProof, stubSource, vandenbergFacts } from "./testing";

/**
 * Issue #439, item 2: the publish gate refuses a tenant whose pages carry a
 * fixture's sentences that are not its own facts. reds-roofing is the case:
 * the vandenberg fixture's body with the name swapped (#114).
 */

const REDS = "reds-roofing-test";
const rename = (s: string) => s.split("Vandenberg Roofing LLC").join("Red's Roofing").split("Vandenberg Roofing").join("Red's Roofing");

let vandenberg: ProspectRecord;
let vandenbergServed: ServedSite;
let redsFacts: BusinessFacts;
let redsPages: Record<string, string>;

beforeAll(async () => {
  vandenberg = { slug: "alpha-roofing", facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  vandenbergServed = await builtServed("alpha-roofing", vandenberg);
  const facts = vandenbergFacts();
  redsFacts = JSON.parse(rename(JSON.stringify(facts))) as BusinessFacts;
  redsPages = Object.fromEntries(Object.entries(vandenbergServed.pages).map(([p, html]) => [p, rename(html)]));
}, 60_000);

function page(...paragraphs: string[]): Record<string, string> {
  return { "/": `<!doctype html><html><head><title>t</title></head><body><main>${paragraphs.map((p) => `<p>${p}</p>`).join("")}</main></body></html>` };
}

function factsWith(patch: Partial<BusinessFacts>): BusinessFacts {
  return { ...vandenbergFacts(), displayName: "Ferndale Roof Co", legalName: "Ferndale Roof Co LLC", ...patch } as BusinessFacts;
}

describe("the fixture-copy corpus", () => {
  it("matches the fixtures on disk (rerun scripts/fixture-copy-corpus.ts when it does not)", () => {
    const onDisk = readFileSync(join(process.cwd(), "src/app/_lib/publish/fixture-copy.generated.json"), "utf8");
    expect(onDisk).toBe(corpusJson(buildFixtureCorpus()));
  });

  it("covers every fixture with pages, the vandenberg replay and the three served samples included", () => {
    for (const slug of ["vandenberg-roofing", "tessaloma-plumbing", "cobbanridge-roofing", "halvernook-heating-cooling"]) {
      expect(FIXTURE_CORPUS.fixtures[slug]?.copy.length ?? 0).toBeGreaterThan(20);
    }
  });
});

describe("a tenant carrying fixture copy is refused", () => {
  it("refuses the vandenberg body under another name, the reds-roofing case", () => {
    const result = fixtureCopyCheck(REDS, redsPages, redsFacts);
    expect(result.ok).toBe(false);
    if (result.ok || result.rule !== FIXTURE_COPY_RULE) throw new Error("expected fixture_copy");
    expect(result.fixtures).toContain("vandenberg-roofing");
    expect(result.sentences).toBeGreaterThanOrEqual(10);
  });

  it("does not excuse a fixture sentence because the tenant's facts carry it word for word from a fixture", () => {
    // redsFacts are vandenberg's facts renamed: the financing and crew lines are fixture facts, not the tenant's own.
    const line = "We use a third party lender: 9.99% APR, no money down, subject to credit approval.";
    expect(fixtureCopyCheck(REDS, page(line), redsFacts).ok).toBe(false);
  });

  it("refuses one fixture sentence among the tenant's own copy, and names no page text", () => {
    const result = fixtureCopyCheck(REDS, page("We have replaced roofs in Ferndale and Royal Oak since 2011.", "We use a third party lender: 9.99% APR, no money down, subject to credit approval."), factsWith({}));
    expect(result).toEqual({ ok: false, rule: FIXTURE_COPY_RULE, fixtures: ["vandenberg-roofing"], sentences: 1 });
  });

  it("refuses a served sample's copy published under another slug", () => {
    for (const sample of readySamples()) {
      expect(fixtureCopyCheck(`${sample.slug}-copy`, sample.pages, factsWith({})).ok, sample.slug).toBe(false);
    }
  });

  it("blocks the publish gate with rule fixture_copy", async () => {
    const site: PublishableSite = {
      ref: "v1",
      channel: "api",
      inputs: vandenbergServed.inputs!,
      record: { slug: REDS, facts: redsFacts, proof: ownerSuppliedProof() },
      pages: redsPages,
      index: [],
      sha256: "x",
    };
    const gated = await gatePublishable(REDS, site, stubSource({ record: site.record, served: vandenbergServed }));
    expect(gated.passed).toBe(false);
    expect(gated.rules[0]).toBe(FIXTURE_COPY_RULE);
  });
});

describe("a tenant whose copy is its own passes", () => {
  it("passes copy that appears in no fixture", () => {
    expect(fixtureCopyCheck("ferndale-roof-co", page("We have replaced roofs in Ferndale and Royal Oak since 2011.", "Every estimate is written down and signed before we start."), factsWith({}))).toEqual({ ok: true });
  });

  it("passes a sentence a fixture also has when it is one of the tenant's own facts", () => {
    const line = "Family run roofing company that works mostly on older homes near Woodward Avenue.";
    const facts = factsWith({ description: line });
    const own = fixtureCopyCheck("ferndale-roof-co", page(line), facts);
    expect(own).toEqual({ ok: true });
    // The same fixture line without the fact is refused.
    const fixtureLine = "We replace and repair roofs in the Pointes and St. Clair Shores.";
    expect(fixtureCopyCheck("ferndale-roof-co", page(fixtureLine), facts).ok).toBe(false);
    expect(fixtureCopyCheck("ferndale-roof-co", page(fixtureLine), factsWith({ description: `${fixtureLine} Since 2011.` })).ok).toBe(true);
  });

  it("ignores short lines, scripts, styles and comments", () => {
    const html = `<html><body><script type="application/ld+json">{"x":"We use a third party lender: 9.99% APR, no money down, subject to credit approval."}</script><style>/* We use a third party lender: 9.99% APR, no money down, subject to credit approval. */</style><!-- We use a third party lender: 9.99% APR, no money down, subject to credit approval. --><p>Call (313) 884-0142.</p></body></html>`;
    expect(fixtureCopyCheck("ferndale-roof-co", { "/": html }, factsWith({}))).toEqual({ ok: true });
  });
});

describe("fixture tenants and samples", () => {
  it("passes the vandenberg replay for a tenant whose facts are the fixture's facts (the publish suites' alpha-roofing)", async () => {
    const source = stubSource({ record: vandenberg, served: vandenbergServed });
    const read = await readPublishable("alpha-roofing", source);
    if (!read.ok) throw new Error(read.reason);
    expect(fixtureCopyCheck("alpha-roofing", read.site.pages, vandenberg.facts)).toEqual({ ok: true });
    expect(await gatePublishable("alpha-roofing", read.site, source)).toEqual({ passed: true, rules: [] });
  });

  it("passes each served sample under its own slug, though samples never publish (SG1)", () => {
    const samples = readySamples();
    expect(samples.map((s) => s.slug).sort()).toEqual(["cobbanridge-roofing", "halvernook-heating-cooling", "tessaloma-plumbing"]);
    for (const sample of samples) {
      const facts = JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__", sample.slug, "facts.json"), "utf8")) as BusinessFacts;
      expect(fixtureCopyCheck(sample.slug, sample.pages, facts), sample.slug).toEqual({ ok: true });
    }
  });
});

describe("fail-safe", () => {
  it("blocks as unchecked when the corpus is empty, the wrong version or missing", () => {
    const pages = page("We have replaced roofs in Ferndale and Royal Oak since 2011.");
    const unchecked = { ok: false, rule: FIXTURE_COPY_UNCHECKED_RULE };
    expect(fixtureCopyCheck("x", pages, factsWith({}), { version: 1, fixtures: {} })).toEqual(unchecked);
    expect(fixtureCopyCheck("x", pages, factsWith({}), { version: 2, fixtures: FIXTURE_CORPUS.fixtures } as unknown as FixtureCorpus)).toEqual(unchecked);
    expect(fixtureCopyCheck("x", pages, factsWith({}), null as unknown as FixtureCorpus)).toEqual(unchecked);
  });

  it("blocks as unchecked when the check throws", () => {
    const broken = { version: 1, fixtures: { f: { factsSha256: null, copy: null, facts: [] } } } as unknown as FixtureCorpus;
    expect(fixtureCopyCheck("x", page("We have replaced roofs in Ferndale and Royal Oak since 2011."), factsWith({}), broken)).toEqual({ ok: false, rule: FIXTURE_COPY_UNCHECKED_RULE });
  });
});
