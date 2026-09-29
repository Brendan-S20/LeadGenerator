import { loadSampleFixture, SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";

/**
 * The sample businesses the gallery may show: the pipeline's list,
 * `SAMPLE_FIXTURES` (`src/lib/pipeline/fixture-samples.ts`), "the only way a
 * fixture becomes a sample", each read through `loadSampleFixture`, which
 * parses the facts through `SampleBusinessFacts` (SG1 flag, SG3 values) and
 * the plan and pages through the pipeline's own schemas. docs/03, INV-10,
 * ruling 2026-09-29 (sprint kk).
 *
 * A fixture that fails to load is kept as an entry with its reason, so
 * `buildSample` refuses it by name and the gallery leaves it out, rather than
 * one broken fixture taking the whole gallery down.
 *
 * The files are read from disk, once per process. The sample routes are
 * statically generated (`generateStaticParams`, `force-static`), so on a
 * deployment they are read at build and never at request time.
 *
 * `trade` is the pipeline's plain word for the card and SG4(c)'s alt text,
 * "Sample site for a made-up {trade} business".
 */
export interface SampleEntry {
  readonly slug: string;
  readonly trade: string;
  readonly facts: unknown;
  readonly plan: unknown;
  readonly pages: readonly unknown[];
  readonly proof?: unknown;
  /** Set when the pipeline's loader refused the fixture; the entry is then never built. */
  readonly loadError?: string;
}

let loaded: readonly SampleEntry[] | null = null;

export function sampleRegistry(): readonly SampleEntry[] {
  if (loaded) return loaded;
  loaded = SAMPLE_FIXTURES.map(({ slug, trade }): SampleEntry => {
    try {
      const f = loadSampleFixture(slug);
      return { slug, trade, facts: f.facts, plan: f.plan, pages: f.pages, ...(f.proof ? { proof: f.proof } : {}) };
    } catch (err) {
      return { slug, trade, facts: null, plan: null, pages: [], loadError: (err as Error).message };
    }
  });
  return loaded;
}
