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
 * Three made-up trade businesses, the demo samples of issue #43, recorded
 * through the handoff channel (ADR-0009) behind the same schemas and QA gate
 * as any other fixture. Each carries `sample: true`, SG3's fictional values,
 * no review of any kind, no tenure or job count, and an SG2 name check in its
 * README.md. This list is the only way a fixture becomes a served sample: the
 * gallery's registry reads it and nothing else.
 *
 * `trade` is the plain word SG4(c)'s thumbnail alt text uses: "Sample site for
 * a made-up {trade} business".
 */
export const SAMPLE_FIXTURES = [
  { slug: "tessaloma-plumbing", trade: "plumbing" },
  { slug: "cobbanridge-roofing", trade: "roofing" },
  { slug: "halvernook-heating-cooling", trade: "heating and cooling" },
] as const satisfies ReadonlyArray<{ slug: string; trade: string }>;

/**
 * The six samples the gallery listed before issue #43, kept as test fixtures.
 * They still carry `sample: true`, so every money and mail path refuses them
 * by flag and by slug (`isSampleSlug`), and the suites that exercise SG1 to
 * SG9 still load them. They are never served: the registry reads
 * `SAMPLE_FIXTURES` only, and `buildSample` refuses these slugs by name.
 * A directory whose facts carry the flag and is in neither list, or a listed
 * one whose facts do not, fails `fixture-samples.test.ts`.
 */
export const TEST_SAMPLE_FIXTURES = [
  { slug: "wendlecote-plumbing", trade: "plumbing" },
  { slug: "varrowmere-electric", trade: "electrical" },
  { slug: "thornquay-auto-repair", trade: "auto repair" },
  { slug: "birchcombe-cabinet-works", trade: "cabinet" },
  { slug: "tallypine-bookkeeping", trade: "bookkeeping" },
  { slug: "quarrenby-marine", trade: "marine repair" },
] as const satisfies ReadonlyArray<{ slug: string; trade: string }>;

export type ServedSampleSlug = (typeof SAMPLE_FIXTURES)[number]["slug"];
export type SampleSlug = ServedSampleSlug | (typeof TEST_SAMPLE_FIXTURES)[number]["slug"];

const ALL_SAMPLE_FIXTURES: ReadonlyArray<{ readonly slug: SampleSlug; readonly trade: string }> = [
  ...SAMPLE_FIXTURES,
  ...TEST_SAMPLE_FIXTURES,
];

export const SAMPLE_FIXTURE_ROOT = join(process.cwd(), "src/lib/pipeline/__fixtures__");

/** A served sample's slug or a test sample's: the slugs every money and mail path refuses (SG1). */
export function isSampleSlug(value: string): value is SampleSlug {
  return ALL_SAMPLE_FIXTURES.some((s) => s.slug === value);
}

/** Only the slugs the gallery may serve. */
export function isServedSampleSlug(value: string): value is ServedSampleSlug {
  return SAMPLE_FIXTURES.some((s) => s.slug === value);
}

/**
 * Issue #43: a served sample states no tenure and no job count. A made-up
 * "since 2009" or "3,106 jobs" on a page sent to a prospect reads as a track
 * record, and nobody can check it. Empty means the facts carry neither.
 */
export function servedSampleFactProblems(facts: { readonly yearFounded?: number; readonly jobsCompleted?: number }): string[] {
  const out: string[] = [];
  if (facts.yearFounded !== undefined) out.push("yearFounded: a served sample states no founding year (issue #43).");
  if (facts.jobsCompleted !== undefined) out.push("jobsCompleted: a served sample states no job count (issue #43).");
  return out;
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
  const entry = ALL_SAMPLE_FIXTURES.find((s) => s.slug === slug);
  if (!entry) throw new Error(`"${slug}" is not a sample fixture. Samples: ${ALL_SAMPLE_FIXTURES.map((s) => s.slug).join(", ")}.`);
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
