import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { buildCandidate } from "./candidate";
import { factsDigest, type StoredSiteInputs } from "./inputs";
import { renderFromInputs } from "./render";
import { gateServedBytes } from "./served-gate";

/**
 * KK7-F1 on the served bytes (docs/03, ruling kk7; pipeline cc09f32): the
 * rendered gate checks a free offer's terms against the record, so the
 * served-bytes gate must hand it the record. Without `facts`, a served page
 * that draws the terms fails closed (`offer-terms-unplaced`), and a page that
 * drops them is never caught as `offer-terms-missing`.
 *
 * The version: the vandenberg replay's stored inputs, its free action named
 * as the record's free offer ("Get My Free Estimate"), rendered against a
 * record that carries that offer with terms.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const TERMS = "For homes within 20 miles of Grosse Pointe Woods.";
const PLATE = `<p class="offer-terms">${TERMS}</p>`;

let facts: BusinessFacts;
let proof: ProofFeed;
let inputs: StoredSiteInputs;
let pages: Record<string, string>;

beforeAll(async () => {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  const base = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
  const built = await buildCandidate({ slug: "offer-roofing", record: { slug: "offer-roofing", facts: base, proof }, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
  if (built.status !== "built") throw new Error("the vandenberg replay should build");

  facts = BusinessFacts.parse({ ...base, freeOffers: [{ kind: "estimate", terms: TERMS }] });
  // The written pages as a model writes them under this record: the free action carries the free label.
  const written = JSON.parse(JSON.stringify(built.site.inputs.pages).split('"Get My Estimate"').join('"Get My Free Estimate"')) as StoredSiteInputs["pages"];
  inputs = { ...built.site.inputs, pages: written, factsSha256: factsDigest(facts) };
  pages = renderFromInputs(inputs, { facts, proof });
});

describe("gateServedBytes hands the rendered gate the record (KK7-F1)", () => {
  it("the renderer draws the terms beside the free action", () => {
    expect(Object.values(pages).some((html) => html.includes(PLATE))).toBe(true);
  });

  it("a served version drawing the record's terms passes", () => {
    const gated = gateServedBytes({ inputs, pages, facts, proof });
    expect(gated.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(gated.passed).toBe(true);
  });

  it("the same version with the terms element removed fails offer-terms-missing", () => {
    const stripped = Object.fromEntries(Object.entries(pages).map(([path, html]) => [path, html.split(PLATE).join("")]));
    const gated = gateServedBytes({ inputs, pages: stripped, facts, proof });
    expect(gated.passed).toBe(false);
    expect(gated.qa.findings.some((f) => f.severity === "blocker" && f.rule === "KK7-F1 offer-terms-missing")).toBe(true);
  });
});
