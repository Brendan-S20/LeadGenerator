import { derivePresentation } from "@/lib/design/derive";
import { composePages } from "@/lib/pipeline/dress";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { gateSample, servedSampleFactProblems, TEST_SAMPLE_FIXTURES, type SampleFixture } from "@/lib/pipeline/fixture-samples";
import { defaultControlUrl } from "@/lib/render/html";
import { SampleBusinessFacts } from "@/lib/schemas/sample";
import { SitePage, SitePlan, type ProofFeed } from "@/lib/schemas/site";
import { factsDigest, proofDigest, SITE_INPUTS_SCHEMA, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { renderFromInputs } from "@/app/_lib/sites/render";
import { gateServedBytes } from "@/app/_lib/sites/served-gate";
import { sampleDocument, sampleDocumentProblems, SAMPLE_BASE } from "./document";
import { sampleRegistry, type SampleEntry } from "./registry";

/**
 * A sample, built the way a real tenant's site is built, from its recorded
 * plan and pages, with no model call. docs/03, INV-10, ruling 2026-09-29
 * (sprint kk), SG1, SG7 and SG8.
 *
 * The steps are the stored-site path's own (`src/app/_lib/sites/`): the
 * pipeline's DRESS composition over the recorded pages, the stored inputs a
 * real preview keeps, `renderFromInputs`, and `gateServedBytes` (the text
 * gate, plan fit, placed images and the rendered gate) over the exact bytes.
 * Differences from a real preview, each on purpose:
 *
 *   - the facts parse through `SampleBusinessFacts`, which refuses a record
 *     without `sample: true` or with any SG3 value that could reach a real
 *     line, inbox, licence or mark, and a served sample carries no founding
 *     year and no job count (issue #43, `servedSampleFactProblems`);
 *   - a test sample fixture (`TEST_SAMPLE_FIXTURES`) is refused by slug;
 *   - no preview banner and no owner block (`previewBanner: false`): a sample
 *     is nobody's preview and has no owner, and SG6 bars the claim path;
 *   - no stock and no owner photos: nothing places them, so owner slots draw
 *     the plate a buyer with no photos gets (SG7);
 *   - the page then goes through `sampleDocument` (the SG4 bar and prefixes,
 *     SG5's noindex and no structured data) and `sampleDocumentProblems`.
 *
 * A sample that fails any step is `refused` with its reasons and is not
 * shown. Built once per process and kept: the inputs are static files.
 */

export type BuiltSample =
  | {
      readonly status: "ready";
      readonly slug: string;
      readonly trade: string;
      readonly name: string;
      /** Finished sample documents by page path, `/` first. */
      readonly pages: Readonly<Record<string, string>>;
    }
  | { readonly status: "refused"; readonly slug: string; readonly reasons: readonly string[] };

/** A slug as fixture directories are named: lower case words and hyphens. */
export const SAMPLE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function sampleSiteUrl(slug: string, controlUrl: string = defaultControlUrl()): string {
  return `${controlUrl.replace(/\/+$/, "")}${SAMPLE_BASE}/${slug}`;
}

export function buildSample(entry: SampleEntry, controlUrl?: string): BuiltSample {
  const { slug } = entry;
  const refused = (reasons: string[]): BuiltSample => ({ status: "refused", slug, reasons });
  if (!SAMPLE_SLUG.test(slug)) return refused([`slug "${slug}" is not a fixture name`]);
  if (entry.loadError !== undefined) return refused([`the pipeline's loader refused it: ${entry.loadError}`]);
  // Issue #43: the six earlier samples are test fixtures now, never served.
  if (TEST_SAMPLE_FIXTURES.some((s) => s.slug === slug)) return refused([`"${slug}" is a test sample fixture and is not served (issue #43)`]);

  const factsParsed = SampleBusinessFacts.safeParse(entry.facts);
  if (!factsParsed.success) {
    return refused(factsParsed.error.issues.map((i) => `facts ${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  const facts = factsParsed.data;
  const tenure = servedSampleFactProblems(facts);
  if (tenure.length > 0) return refused(tenure.map((p) => `facts ${p}`));

  const planParsed = SitePlan.safeParse(entry.plan);
  if (!planParsed.success) return refused(planParsed.error.issues.map((i) => `plan ${i.path.join(".")}: ${i.message}`));
  const plan = planParsed.data;

  // The fixture replay's own rule: pages in the plan's order, matched by path.
  const byPath = new Map<string, unknown>();
  for (const raw of entry.pages) {
    const path = (raw as { path?: unknown }).path;
    if (typeof path === "string") byPath.set(path, raw);
  }
  const written = [];
  for (const spec of plan.pages) {
    const raw = byPath.get(spec.path);
    if (raw === undefined) return refused([`no recorded page for ${spec.path}`]);
    const page = SitePage.safeParse(raw);
    if (!page.success) return refused(page.error.issues.map((i) => `page ${spec.path} ${i.path.join(".")}: ${i.message}`));
    written.push(page.data);
  }

  let proof: ProofFeed | undefined;
  if (entry.proof !== undefined) {
    try {
      proof = parseFixtureProof(JSON.stringify(entry.proof), `${slug}/proof.json`);
    } catch (err) {
      return refused([(err as Error).message]);
    }
  }

  // The pipeline's own sample gate first (text gate on the preview surface,
  // SG1, SG3 and SG7 blockers, plan fit), exactly as `fixture-samples.test.ts`
  // runs it.
  const own = gateSample({ slug: slug as SampleFixture["slug"], trade: entry.trade, facts, plan, pages: written, proof });
  if (!own.passed) {
    return refused(own.findings.filter((f) => f.severity === "blocker").map((f) => `sample gate ${f.rule} at ${f.where}: ${f.detail}`));
  }

  const pages = composePages(written, facts, plan);

  const inputs: StoredSiteInputs = {
    schema: SITE_INPUTS_SCHEMA,
    plan,
    pages,
    stock: [],
    presentation: derivePresentation(slug, plan.theme, plan.pack),
    siteUrl: sampleSiteUrl(slug, controlUrl),
    surface: "preview",
    previewBanner: false,
    factsSha256: factsDigest(facts),
    proofSha256: proofDigest(proof),
    seed: slug,
    ownerPhotos: {},
    // ADR-0026: a sample re-recorded under contract 2 renders its template
    // cells and is gated at 2 by the two calls below; contract 1 (every sample
    // today) carries no field, so its bytes are what they were.
    ...(entry.claimsContract === 2 ? { claimsContract: 2 as const } : {}),
  };
  const rendered = renderFromInputs(inputs, { facts, ...(proof ? { proof } : {}) });

  const gate = gateServedBytes({ inputs, pages: rendered, facts, ...(proof ? { proof } : {}) });
  if (!gate.passed) {
    return refused(
      gate.qa.findings.filter((f) => f.severity === "blocker").map((f) => `QA ${f.rule} at ${f.where}: ${f.detail}`),
    );
  }

  const pagePaths = new Set(Object.keys(rendered));
  const finished: Record<string, string> = {};
  const problems: string[] = [];
  for (const [path, html] of Object.entries(rendered)) {
    const doc = sampleDocument(html, { slug, pagePaths });
    for (const p of sampleDocumentProblems(doc, slug)) problems.push(`${path}: ${p}`);
    finished[path] = doc;
  }
  if (problems.length > 0) return refused(problems);

  return { status: "ready", slug, trade: entry.trade, name: facts.displayName, pages: finished };
}

const caches = new WeakMap<readonly SampleEntry[], Map<string, BuiltSample>>();

/** Every registered sample, built once per process. Refused ones are kept too, so a refusal is not rebuilt per request. */
export function allSamples(registry: readonly SampleEntry[] = sampleRegistry()): BuiltSample[] {
  let memo = caches.get(registry);
  if (!memo) {
    memo = new Map();
    caches.set(registry, memo);
  }
  const built = memo;
  return registry.map((entry) => {
    const hit = built.get(entry.slug);
    if (hit) return hit;
    const fresh = buildSample(entry);
    built.set(entry.slug, fresh);
    return fresh;
  });
}

/** The samples the gallery shows: built, gated and checked. */
export function readySamples(registry?: readonly SampleEntry[]): Extract<BuiltSample, { status: "ready" }>[] {
  return allSamples(registry).filter((s): s is Extract<BuiltSample, { status: "ready" }> => s.status === "ready");
}

/** One page of one ready sample, or null for anything else. */
export function samplePage(slug: string, path: string, registry?: readonly SampleEntry[]): string | null {
  const sample = readySamples(registry).find((s) => s.slug === slug);
  if (!sample) return null;
  return Object.prototype.hasOwnProperty.call(sample.pages, path) ? (sample.pages[path] as string) : null;
}
