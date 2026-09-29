import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts } from "@/lib/schemas/site";
import type { SampleEntry } from "./registry";

/**
 * Test entries for the sample route. Never registered, never served.
 *
 * `syntheticSample` is the `vandenberg-roofing` composite (an authored test
 * fixture, not a real prospect's record) with every value SG3 names swapped
 * for a fictional one and its financing section dropped, so a gate-passing
 * sample exists for the tests before the pipeline's recorded samples land.
 * It proves the route's machinery, not any sample's content: the gallery only
 * ever shows entries in `SAMPLE_REGISTRY`.
 *
 * `vandenbergAsIs` is the same fixture untouched: not a sample, so every path
 * must refuse it.
 */

const DIR = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

function read(rel: string): unknown {
  return JSON.parse(readFileSync(join(DIR, rel), "utf8")) as unknown;
}

function pageFiles(): string[] {
  return readdirSync(join(DIR, "pages")).filter((n) => n.endsWith(".json") && !n.includes("hallucinated"));
}

export function vandenbergAsIs(slug = "vandenberg-roofing"): SampleEntry {
  return {
    slug,
    trade: "roofing",
    facts: read("facts.json"),
    plan: read("plan.json"),
    pages: pageFiles().map((n) => read(`pages/${n}`)),
    proof: read("proof.json"),
  };
}

/**
 * The fixture's own phone and licence values, read from its facts rather than
 * typed here, swapped for fictional ones wherever the recorded pages print
 * them (as text and as a `tel:` href).
 */
function swaps(f: BusinessFacts): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (f.phone) {
    out.push([f.phone, "(313) 555-0142"]);
    out.push([`+1${f.phone.replace(/\D/g, "").slice(-10)}`, "+13135550142"]);
  }
  for (const l of f.licenses) if (l.number) out.push([l.number, "SAMPLE-0142"]);
  return out;
}

function swapped(raw: string, pairs: Array<[string, string]>): string {
  return pairs.reduce((s, [from, to]) => s.split(from).join(to), raw);
}

export function syntheticSample(slug = "test-sample-roofing"): SampleEntry {
  const f = BusinessFacts.parse(read("facts.json"));
  const { financing: _financing, ...rest } = f;
  const facts = {
    ...rest,
    sample: true,
    phone: "(313) 555-0142",
    email: "office@example.com",
    licenses: f.licenses.map((l) => ({ ...l, number: "SAMPLE-0142" })),
    certifications: [],
    insuranceAccepted: [],
    people: f.people.map(({ credential: _c, ...p }) => p),
    brands: [],
  };
  const pairs = swaps(f);
  const plan = read("plan.json") as { pages: Array<{ sections: string[] }> };
  for (const p of plan.pages) p.sections = p.sections.filter((k) => k !== "financing");
  const pages = pageFiles().map((n) => {
    const page = JSON.parse(swapped(readFileSync(join(DIR, "pages", n), "utf8"), pairs)) as { sections: Array<{ kind: string }> };
    page.sections = page.sections.filter((s) => s.kind !== "financing");
    return page;
  });
  return { slug, trade: "roofing", facts, plan, pages, proof: { reviews: [] } };
}
