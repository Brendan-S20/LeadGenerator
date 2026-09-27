import { generateSite } from "@/lib/pipeline/run";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import { derivePresentation } from "@/lib/design/derive";
import { defaultStockPort } from "@/app/_lib/media/stock-port";
import { factsDigest, proofDigest, SITE_INPUTS_SCHEMA, type StoredSiteInputs } from "./inputs";
import { ensureModelsProvider } from "./provider-bootstrap";
import { renderFromInputs } from "./render";
import {
  beginGeneration,
  defaultRoots,
  loadProspect,
  readFailure,
  readStoredSite,
  writeFailure,
  writeStoredSite,
  type FailureRecord,
  type GenerationRecord,
  type ProspectRecord,
  type StoreRoots,
} from "./store";

/**
 * Generate-on-request: the orchestration behind the sprint contract in
 * `.claude/hive/STATE.md`. A slug generates only if a prospect record exists,
 * generation is single-flight per slug, and the stored result is immutable.
 *
 * Single-flight is an in-process `Map<slug, Promise>`, which is the whole of
 * the concurrency control. That is correct for one Node process and wrong the
 * moment there are two: a second instance holds its own empty map and would
 * start a second generation for the same slug at the same time. Phase 1 runs
 * one instance, so this is acceptable, and it is exactly the gap Phase 2's DB
 * lease (a row claimed with a `SELECT ... FOR UPDATE SKIP LOCKED` or
 * equivalent, per ADR-0006's queue) closes. Anyone deploying this behind
 * multiple instances before that lands has reintroduced the double-generation
 * bug this map exists to prevent.
 */

const TENANT_ROOT =
  // Mirrors `middleware.ts`'s own default. Kept as a separate constant rather
  // than imported from there: this value only ever builds a canonical URL and
  // JSON-LD `@id`, never a host-to-tenant trust decision, so it does not
  // belong sharing a definition with the file that makes that decision.
  process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

const DEFAULT_TIMEOUT_MS = 2500;

export type SiteOutcome =
  | { status: "not_found" }
  | { status: "pending" }
  | { status: "failed"; failure: FailureRecord }
  | { status: "ready"; pages: Record<string, string>; generation: GenerationRecord };

type Settled =
  | { status: "ready"; pages: Record<string, string>; generation: GenerationRecord }
  | { status: "failed"; failure: FailureRecord };

/** Phase 1's whole concurrency control. See the module comment. */
const inflight = new Map<string, Promise<Settled>>();

export interface RequestSiteOptions {
  roots?: StoreRoots;
  /** How long a request waits for a fresh generation before it is shown the
   * pending page instead. Generation keeps running in the background either
   * way; this only bounds how long the HTTP response holds the connection. */
  timeoutMs?: number;
  /**
   * The stock library DRESS places from (INV-29, ADR-0020). Omitted, the
   * backend's: none in files mode, the store's `Db` in postgres mode
   * (`defaultStockPort`). `null` places no stock. Tests pass one.
   */
  stockPort?: StockLibraryPort | null;
}

export async function requestSite(slug: string, opts: RequestSiteOptions = {}): Promise<SiteOutcome> {
  const roots = opts.roots ?? defaultRoots();

  const record = await loadProspect(slug, roots);
  if (!record) return { status: "not_found" };

  // Checked before the in-flight map and before starting anything: a
  // recorded failure is bounded. It is served as-is until the operator
  // deletes `failure.json`, never retried automatically. This is what makes
  // "clears the in-flight entry" on failure safe rather than a silent retry
  // loop: the in-flight entry being gone does not mean generation is eligible
  // again, this check does.
  const failure = await readFailure(slug, roots);
  if (failure) return { status: "failed", failure };

  // Immutability: once a site is stored, it is served, never regenerated.
  const stored = await readStoredSite(slug, roots);
  if (stored) return { status: "ready", pages: stored.pages, generation: stored.generation };

  let entry = inflight.get(slug);
  if (!entry) {
    const stockPort = opts.stockPort !== undefined ? opts.stockPort : defaultStockPort();
    entry = runGeneration(slug, record, roots, stockPort);
    inflight.set(slug, entry);
    // No `await` between the `get` above and this `set`: single-flight holds
    // because nothing yields the event loop in between, not because of any
    // lock. The store reads above do await (the store is async since
    // ADR-0017), so a request can pass them just before another request's
    // generation settles and clears its entry; `runGeneration` re-reads the
    // store before it spends anything, which closes that window in process.
    void entry.finally(() => {
      if (inflight.get(slug) === entry) inflight.delete(slug);
    });
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const PENDING = Symbol("pending");
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<typeof PENDING>((resolve) => {
    timer = setTimeout(() => resolve(PENDING), timeoutMs);
  });
  const race = await Promise.race([entry, timeout]);
  clearTimeout(timer!);
  if (race === PENDING) return { status: "pending" };
  return race;
}

async function runGeneration(slug: string, record: ProspectRecord, roots: StoreRoots, stockPort: StockLibraryPort | null): Promise<Settled> {
  // The re-read described at the in-flight map: a generation that settled
  // between this request's store reads and its map lookup is served, not
  // repeated.
  const settledFailure = await readFailure(slug, roots);
  if (settledFailure) return { status: "failed", failure: settledFailure };
  const settled = await readStoredSite(slug, roots);
  if (settled) return { status: "ready", pages: settled.pages, generation: settled.generation };

  const startedAt = new Date();
  const { channel } = ensureModelsProvider();

  try {
    await beginGeneration(slug, { channel, startedAt: startedAt.toISOString() }, roots);
    const seed = record.seed ?? slug;
    const siteUrl = `https://${slug}.${TENANT_ROOT}`;
    // Stock is wired only now that `/_media` serves it (src/app/_lib/media/
    // serve.ts): a band whose bytes 404 is worse than no band. With no port,
    // or an empty library, generateSite places nothing and makes no place
    // call, and the pages below render byte for byte as before stock.
    const result = await generateSite(record.facts, {
      proof: record.proof,
      surface: "preview",
      siteUrl,
      ...(stockPort ? { stock: { port: stockPort, slug, seed } } : {}),
    });
    const finishedAt = new Date();

    if (!result.qa.passed) {
      // The QA gate's word is final here exactly as it is on every other
      // channel: a site that fails it is a failed generation, not a
      // degraded one. Nothing is written to `pages.json`.
      const blockers = result.qa.findings.filter((f) => f.severity === "blocker");
      const failure: FailureRecord = {
        error: `QA gate failed: ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}.`,
        at: finishedAt.toISOString(),
        qa: { findings: result.qa.findings },
      };
      await writeFailure(slug, failure, roots);
      return { status: "failed", failure };
    }

    // What the pages are rendered from, stored beside them so a later owner
    // photo promote can rebuild this exact site with no model call
    // (`./inputs.ts`, ADR-0019 decision 6). The placed stock is exactly what
    // the QA gate rendered and passed, stored as root-relative /_media URLs
    // under the tenant's media ids; the tenant `media` rows DRESS minted are
    // its durable record. An empty placement renders no band, so the page
    // bytes match a site generated before stock existed.
    const inputs: StoredSiteInputs = {
      schema: SITE_INPUTS_SCHEMA,
      plan: result.plan,
      pages: result.pages,
      stock: result.stock,
      presentation: derivePresentation(seed, result.plan.theme),
      siteUrl,
      surface: "preview",
      previewBanner: true,
      factsSha256: factsDigest(record.facts),
      proofSha256: proofDigest(record.proof),
      seed,
      ownerPhotos: {},
    };
    const pages = renderFromInputs(inputs, { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) });

    const generation: GenerationRecord = {
      channel,
      costUsd: result.costUsd,
      ms: result.ms,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      qa: { passed: result.qa.passed, metrics: result.qa.metrics, findings: result.qa.findings },
    };

    await writeStoredSite(slug, { pages, generation, inputs }, roots);
    // Insert if absent: if another writer got there first, its site is the
    // one that serves, and this response serves it too.
    const served = await readStoredSite(slug, roots);
    if (served) return { status: "ready", pages: served.pages, generation: served.generation };
    return { status: "ready", pages, generation };
  } catch (err) {
    const failure: FailureRecord = {
      error: err instanceof Error ? err.message : String(err),
      at: new Date().toISOString(),
    };
    await writeFailure(slug, failure, roots);
    return { status: "failed", failure };
  }
}
