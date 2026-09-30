import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SitePage, SitePlan, type ClaimsContract, type ProofFeed } from "@/lib/schemas/site";
import { SampleBusinessFacts } from "@/lib/schemas/sample";
import { fixtureClaimsContract } from "@/app/_lib/sites/fixture-contract";
import { loadFixtureProof } from "./fixture-proof";
import { checkPlanFit, runQaGate, type QaReport } from "./qa";

/**
 * The public sample gallery's fixtures. docs/03 INV-10, ruling 2026-09-29
 * (sprint kk), SG1 to SG9.
 *
 * Six made-up businesses, recorded through the handoff channel (ADR-0009)
 * behind the same schemas and QA gate as any other fixture. Each carries
 * `sample: true`, SG3's fictional values, no review of any kind, and an SG2
 * name check in its README.md. This list is the only way a fixture becomes a
 * sample: a directory whose facts carry the flag but is not listed here, or a
 * listed one whose facts do not, fails `fixture-samples.test.ts`.
 *
 * `trade` is the plain word SG4(c)'s thumbnail alt text uses: "Sample site for
 * a made-up {trade} business".
 */
export const SAMPLE_FIXTURES = [
  { slug: "wendlecote-plumbing", trade: "plumbing" },
  { slug: "varrowmere-electric", trade: "electrical" },
  { slug: "thornquay-auto-repair", trade: "auto repair" },
  { slug: "birchcombe-cabinet-works", trade: "cabinet" },
  { slug: "tallypine-bookkeeping", trade: "bookkeeping" },
  { slug: "quarrenby-marine", trade: "marine repair" },
] as const satisfies ReadonlyArray<{ slug: string; trade: string }>;

export type SampleSlug = (typeof SAMPLE_FIXTURES)[number]["slug"];

export const SAMPLE_FIXTURE_ROOT = join(process.cwd(), "src/lib/pipeline/__fixtures__");

export function isSampleSlug(value: string): value is SampleSlug {
  return SAMPLE_FIXTURES.some((s) => s.slug === value);
}

export interface SampleFixture {
  readonly slug: SampleSlug;
  readonly trade: string;
  readonly facts: SampleBusinessFacts;
  readonly plan: SitePlan;
  /** In plan order, exactly as recorded (DRESS's composition already applied at record time). */
  readonly pages: SitePage[];
  /** `{ reviews: [] }` where the pack places a reviews section, so the gate can see it is empty; absent otherwise. */
  readonly proof: ProofFeed | undefined;
  /**
   * The claims contract the sample's copy was written under (ADR-0026), from
   * its `handoff.json` through `fixtureClaimsContract`: absent there means 1.
   * Every sample is 1 today. `gateSample` gates at it; a sample object built
   * without it is gated at the contract its fixture directory records.
   */
  readonly claimsContract?: ClaimsContract;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

/**
 * Reads one sample's recorded artifacts, parsed through the pipeline's own
 * schemas. The facts go through `SampleBusinessFacts`, so a sample whose SG1
 * flag or SG3 values were edited away does not load at all. Throws on an
 * unknown slug rather than falling back to any other fixture.
 */
export function loadSampleFixture(slug: string, root: string = SAMPLE_FIXTURE_ROOT): SampleFixture {
  const entry = SAMPLE_FIXTURES.find((s) => s.slug === slug);
  if (!entry) throw new Error(`"${slug}" is not a sample fixture. Samples: ${SAMPLE_FIXTURES.map((s) => s.slug).join(", ")}.`);
  const dir = join(root, entry.slug);
  const facts = SampleBusinessFacts.parse(readJson(join(dir, "facts.json")));
  const plan = SitePlan.parse(readJson(join(dir, "plan.json")));
  const pages = plan.pages.map((spec) => {
    // The recorded file name, the same slug the recorder writes (a page path
    // with its slashes trimmed and every other run of non-alphanumerics a hyphen).
    const trimmed = spec.path.replace(/^\/+|\/+$/g, "");
    const name = trimmed === "" ? "home" : trimmed.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
    const file = join(dir, "pages", `${name}.json`);
    if (!existsSync(file)) throw new Error(`Sample ${entry.slug}: no recorded page for ${spec.path} (${file}).`);
    const page = SitePage.parse(readJson(file));
    if (page.path !== spec.path) throw new Error(`Sample ${entry.slug}: ${file} records ${page.path}, not ${spec.path}.`);
    return page;
  });
  return { slug: entry.slug, trade: entry.trade, facts, plan, pages, proof: loadFixtureProof(dir), claimsContract: fixtureClaimsContract(dir) };
}

/**
 * The QA gate over a loaded sample, on the preview surface (a sample never
 * publishes, SG1), plus plan fit, at the sample's claims contract (ADR-0026):
 * `sample.claimsContract` when the caller carries it, else the contract the
 * fixture directory records under SAMPLE_FIXTURE_ROOT, so a caller that builds
 * the object by hand cannot gate a contract 2 sample under the looser 1. A
 * serving route can refuse a sample whose report does not pass, which it never
 * should once the test suite is green.
 */
export function gateSample(sample: SampleFixture): QaReport {
  const claimsContract = sample.claimsContract ?? fixtureClaimsContract(join(SAMPLE_FIXTURE_ROOT, sample.slug));
  const report = runQaGate(sample.pages, sample.facts, sample.plan.pack, sample.proof, "preview", undefined, claimsContract);
  report.findings.push(...checkPlanFit(sample.plan));
  report.passed = report.findings.every((f) => f.severity !== "blocker");
  return report;
}
