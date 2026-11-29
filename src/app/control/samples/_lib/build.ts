import { derivePresentation } from "@/lib/design/derive";
import { composePages } from "@/lib/pipeline/dress";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { gateSample, servedSampleFactProblems, TEST_SAMPLE_FIXTURES, type SampleFixture } from "@/lib/pipeline/fixture-samples";
import { SampleBusinessFacts } from "@/lib/schemas/sample";
import { SitePage, SitePlan, type ProofFeed } from "@/lib/schemas/site";
import { factsDigest, proofDigest, SITE_INPUTS_SCHEMA, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { renderInputFor } from "@/app/_lib/sites/render";
import { defaultControlUrl, renderSite } from "@/lib/render/html";
import { gateServedBytes } from "@/app/_lib/sites/served-gate";
import { sampleDocument, sampleDocumentProblems, SAMPLE_BASE } from "./document";
import { withOfferCoupon } from "@/app/_lib/site-offers/coupon";
import { sampleOfferFor } from "./offers";
import { rewriteSamplePhotoPaths, sampleOwnerPhotos, samplePhotoFindingAllowed } from "./photos";
import { sampleRegistry, type SampleEntry } from "./registry";

/**
 * A sample, built the way a real tenant's site is built, from its recorded
 * plan and pages, with no model call. docs/03, INV-10, ruling 2026-09-29
 * (sprint kk), SG1, SG7 and SG8.
 *
 * The steps are the stored-site path's own (`src/app/_lib/sites/`): the
 * pipeline's DRESS composition over the recorded pages, the stored inputs a
 * real preview keeps, `renderInputFor` and `renderSite` (what
 * `renderFromInputs` runs, here a page at a time), and `gateServedBytes` (the text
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
 *   - no stock band and, for every sample but the three served ones, no owner
 *     photos, so owner slots draw the plate a buyer with no photos gets
 *     (SG7). Issue #82 is the one exception: `SAMPLE_FIXTURES` carry stock
 *     photos from `./photos` in their existing hero slots, and nowhere
 *     else (not the gallery: a photo over a job caption is job proof). Every page still passes the full gate without its
 *     photo; the photo render is gated again in full, letting through only
 *     the INV-29 S5 position findings for that page's own listed photo
 *     (`samplePhotoFindingAllowed`). The paths move to the sample's photo
 *     root after the gate;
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

export function buildSample(entry: SampleEntry, controlUrl?: string, now: Date = new Date()): BuiltSample {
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
  const ctx = { facts, ...(proof ? { proof } : {}) };
  const rendered: Record<string, string> = {};
  const blockers: string[] = [];
  const blockersOf = (gate: ReturnType<typeof gateServedBytes>) =>
    gate.qa.findings.filter((f) => f.severity === "blocker").map((f) => `QA ${f.rule} at ${f.where}: ${f.detail}`);
  // Every page first renders and gates exactly as before #82: no photos, all
  // pages in one `gateServedBytes` call (so the cross-page checks see the
  // whole site), the full gate, nothing skipped or relaxed (docs/03, kk3).
  for (const page of inputs.pages) rendered[page.path] = renderSite(renderInputFor(inputs, ctx, page.path));
  blockers.push(...blockersOf(gateServedBytes({ inputs, pages: { ...rendered }, ...ctx })));
  for (const page of inputs.pages) {
    // Issue #82: a served sample's page with a stock hero photo renders again
    // with it and runs the same full gate on those bytes. The only findings
    // let through are the two INV-29 S5 position findings the exception
    // itself causes, for this page's own listed photo (`samplePhotoFindingAllowed`);
    // any other finding refuses the sample.
    const ownerPhotos = sampleOwnerPhotos(slug, page.path);
    if (Object.keys(ownerPhotos).length > 0) {
      const withPhoto: StoredSiteInputs = { ...inputs, ownerPhotos };
      const html = renderSite(renderInputFor(withPhoto, ctx, page.path));
      const gate = gateServedBytes({ inputs: withPhoto, pages: { [page.path]: html }, ...ctx, ownerPhotos });
      blockers.push(
        ...gate.qa.findings
          .filter((f) => f.severity === "blocker" && !samplePhotoFindingAllowed(f, slug, page.path, html))
          .map((f) => `QA ${f.rule} at ${f.where}: ${f.detail}`),
      );
      rendered[page.path] = html;
    }
  }
  if (blockers.length > 0) return refused([...new Set(blockers)]);

  const pagePaths = new Set(Object.keys(rendered));
  const finished: Record<string, string> = {};
  const problems: string[] = [];
  /* Issue #196: the demo's made-up offer, drawn into the home page's hero
     coupon slot the way the serve path draws an owner's row, after the gate
     and before the document checks, so the coupon is checked for links and
     forms like the rest of the page. No slot (any other theme), no entry, an
     expired entry or a refused one: nothing is drawn. */
  const offer = sampleOfferFor(slug, facts, plan.pack, now);
  for (const [path, html] of Object.entries(rendered)) {
    let doc = sampleDocument(rewriteSamplePhotoPaths(html, slug), { slug, pagePaths });
    if (offer && path === "/") doc = withOfferCoupon(doc, offer, { sample: true, now });
    for (const p of sampleDocumentProblems(doc, slug)) problems.push(`${path}: ${p}`);
    finished[path] = doc;
  }
  if (problems.length > 0) return refused(problems);

  return { status: "ready", slug, trade: entry.trade, name: facts.displayName, pages: finished };
}

const caches = new WeakMap<readonly SampleEntry[], Map<string, BuiltSample>>();

/**
 * When the C8 shots and `sample-shots.manifest.json` were taken. The shot
 * test and both capture scripts render at this instant, which is inside the
 * Halvernook offer (1 Nov 2026 through 31 Jan 2027) and still in 2026, so
 * the coupon reads "Ends Jan 31, 2027." The live `/samples` route does not
 * use it: those pages are generated with `readySamples()` at deploy
 * (`force-static`), and a later deploy follows that build's own clock.
 * Passing a clock to `readySamples` skips the process cache, so a pinned
 * render cannot be reused as the live one.
 */
export const SAMPLE_SHOT_AT = new Date("2026-12-01T17:00:00.000Z");

/** Every registered sample, built once per process. Refused ones are kept too, so a refusal is not rebuilt per request. */
export function allSamples(registry: readonly SampleEntry[] = sampleRegistry(), now?: Date): BuiltSample[] {
  if (now !== undefined) return registry.map((entry) => buildSample(entry, undefined, now));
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
export function readySamples(registry?: readonly SampleEntry[], now?: Date): Extract<BuiltSample, { status: "ready" }>[] {
  return allSamples(registry, now).filter((s): s is Extract<BuiltSample, { status: "ready" }> => s.status === "ready");
}

/** One page of one ready sample, or null for anything else. */
export function samplePage(slug: string, path: string, registry?: readonly SampleEntry[]): string | null {
  const sample = readySamples(registry).find((s) => s.slug === slug);
  if (!sample) return null;
  return Object.prototype.hasOwnProperty.call(sample.pages, path) ? (sample.pages[path] as string) : null;
}
