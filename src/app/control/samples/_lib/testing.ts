import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SampleEntry } from "./registry";

/**
 * Test entries for the sample route. Never registered, never served.
 *
 * `syntheticSample` is the recorded `thornquay-auto-repair` sample under
 * another slug: a gate-passing sample the route's machinery can be tested on
 * without depending on the registry. It used to be the `vandenberg-roofing`
 * composite with its SG3 values swapped, but a roofing composite can no longer
 * pass as a sample: it carries no street (SG3), and its pack's licence line
 * needs one (INV-11), and no check is relaxed for a sample (docs/03 INV-10,
 * status kk3).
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
  const { read, pages } = reader(join(FIXTURES, "thornquay-auto-repair"));
  return { slug, trade: "auto repair", facts: read("facts.json"), plan: read("plan.json"), pages: pages() };
}
