import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureClaimsContract } from "@/app/_lib/sites/fixture-contract";
import type { SampleEntry } from "./registry";

/**
 * Test entries for the sample route. Never registered, never served.
 *
 * `syntheticSample` is the recorded `tessaloma-plumbing` sample under
 * another slug: a gate-passing sample the route's machinery can be tested on
 * without depending on the registry. It was `thornquay-auto-repair` until
 * issue #43, which retired that sample to a test fixture (it carries a
 * founding year, which a served sample may not). Its handoff.json records
 * claims contract 2, so the entry carries it, as the registry's would.
 *
 * `vandenbergAsIs` is the `vandenberg-roofing` fixture untouched: not a
 * sample, so every path must refuse it.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");

function reader(dir: string) {
  const read = (rel: string): unknown => JSON.parse(readFileSync(join(dir, rel), "utf8")) as unknown;
  const pages = (): unknown[] =>
    readdirSync(join(dir, "pages"))
      .filter((n) => n.endsWith(".json") && !n.includes("hallucinated"))
      .map((n) => read(`pages/${n}`));
  return { read, pages };
}

export function vandenbergAsIs(slug = "vandenberg-roofing"): SampleEntry {
  const { read, pages } = reader(join(FIXTURES, "vandenberg-roofing"));
  return {
    slug,
    trade: "roofing",
    facts: read("facts.json"),
    plan: read("plan.json"),
    pages: pages(),
    proof: read("proof.json"),
  };
}

export function syntheticSample(slug = "test-sample-roofing"): SampleEntry {
  const dir = join(FIXTURES, "tessaloma-plumbing");
  const { read, pages } = reader(dir);
  return {
    slug,
    trade: "plumbing",
    facts: read("facts.json"),
    plan: read("plan.json"),
    pages: pages(),
    proof: read("proof.json"),
    claimsContract: fixtureClaimsContract(dir),
  };
}
