import { after } from "next/server";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import { defaultStockPort } from "@/app/_lib/media/stock-port";
import { buildCandidate } from "./candidate";
import { planTierFor } from "./plan-tier";
import { spendOfError } from "@/lib/pipeline/run";
import {
  defaultFirstGenerationPhotoDeps,
  finishFirstGenerationPhotos,
  offerFirstGenerationPhotos,
  type FirstGenerationPhotoDeps,
} from "./first-generation-photos";
import { ensureModelsProvider } from "./provider-bootstrap";
import {
  beginGeneration,
  defaultRoots,
  loadProspect,
  readFailure,
  readServedSite,
  readStoredSite,
  writeFailure,
  writeStoredSite,
  type FailureRecord,
  type GenerationRecord,
  type ProspectRecord,
  type ServedSite,
  type StoreRoots,
} from "./store";
import { alertProductionError } from "@/app/_lib/ops/error-alert";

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
 *
 * OWNER PHOTOS (docs/03 INV-14, "Ruling 2026-09-28, a first generation places
 * approved owner photos", GP1 to GP7; ADR-0019 addendum 2026-09-28). This is
 * the first generation, where nothing is stored and nothing is served, and
 * the regenerate's `first_generation` branch runs exactly this. For a claimed
 * tenant whose photos-up email can be sent, the build is offered the approved
 * owner photos from live rows (`./first-generation-photos.ts`), and the
 * version records what DRESS drew as its `ownerChange`. THE PROMOTE RUNS
 * AFTER THE WRITE: once the site is written and re-read, whenever the served
 * version's owner change is unfinished, `promoteOwnerPhotos` is awaited
 * inside this generation's own promise (never fire and forget), writing one
 * site_photos action_log row per grant at the version's finish and sending
 * the photos-up email. Its throw or refusal is logged naming the slug and
 * never reaches `writeFailure`: the site is written and serves ready, and CF2,
 * the B3 alert and `photo-link --approve` finish it.
 *
 * KEPT ALIVE PAST THE RESPONSE (docs/03 INV-14, condition GP4a). A request
 * that answers `pending` returns before its generation settles, and on a
 * serverless host nothing would keep the write and the promote running once
 * the response is sent. So a request that returns `pending` hands the
 * generation to `keepAlive`, which defaults to Next's `after()`: the host
 * keeps the function alive until that promise settles, bounded by the
 * route's `maxDuration`. The promise handed over never rejects (a throw is
 * logged naming the slug and the error class), so it can never become an
 * error response or an unhandled rejection. Outside a request scope (tests,
 * scripts) `after()` throws, the process itself keeps the promise alive, and
 * behavior is unchanged.
 */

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
  /**
   * Where a first generation's owner photos come from and how the promote
   * after the write is reached (`./first-generation-photos.ts`). Omitted,
   * this process's wiring over `roots`; `null` offers none and runs no
   * promote. Tests pass their own.
   */
  ownerPhotos?: FirstGenerationPhotoDeps | null;
  /**
   * GP4a: where a generation this request returns before is handed so the
   * host keeps it alive past the response. Omitted, `keepAliveAfterResponse`
   * (Next's `after()`). The promise it receives never rejects. Tests pass one.
   */
  keepAlive?: (settling: Promise<void>) => void;
}

/** An error's class name, never its message (ADR-0024 decision 2). */
function errorClassOf(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  return /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(err.name) ? err.name : "Error";
}

/**
 * The generation as handed to `keepAlive`: settles when it does and never
 * rejects. A throw after the response is logged naming the slug and the
 * error class; the request that returned `pending` has already answered.
 */
export function settlingOf(slug: string, entry: Promise<unknown>): Promise<void> {
  return entry.then(
    () => undefined,
    (err: unknown) => {
      console.error(`[generate] ${slug}: generation threw after the response (${errorClassOf(err)})`);
    },
  );
}

/**
 * The default `keepAlive`: Next's `after()`, which on Vercel passes the
 * promise to the platform's `waitUntil`. Never throws into the request.
 * Outside a request scope (Next error E468: tests, scripts) there is nothing
 * to extend and the process keeps the promise alive, so it is silent. Any
 * other refusal (no `waitUntil` in this environment) is logged, because on a
 * serverless host it means the promote can be cut off.
 */
export function keepAliveAfterResponse(settling: Promise<void>): void {
  try {
    after(settling);
  } catch (err) {
    const code = (err as { __NEXT_ERROR_CODE?: unknown } | null)?.__NEXT_ERROR_CODE;
    if (code !== "E468") console.error(`[generate] after() refused the in-flight generation (${errorClassOf(err)})`);
  }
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
    const photos = opts.ownerPhotos !== undefined ? opts.ownerPhotos : defaultFirstGenerationPhotoDeps(roots);
    entry = runGeneration(slug, record, roots, stockPort, photos);
    inflight.set(slug, entry);
    // No `await` between the `get` above and this `set`: single-flight holds
    // because nothing yields the event loop in between, not because of any
    // lock. The store reads above do await (the store is async since
    // ADR-0017), so a request can pass them just before another request's
    // generation settles and clears its entry; `runGeneration` re-reads the
    // store before it spends anything, which closes that window in process.
    // Cleared on either settlement. `.then(clear, clear)`, not `.finally`:
    // a `finally` chain re-rejects with the generation's own throw and nobody
    // would handle it, an unhandled rejection in the server process.
    const started = entry;
    const clear = () => {
      if (inflight.get(slug) === started) inflight.delete(slug);
    };
    void started.then(clear, clear);
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const PENDING = Symbol("pending");
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<typeof PENDING>((resolve) => {
    timer = setTimeout(() => resolve(PENDING), timeoutMs);
  });
  const race = await Promise.race([entry, timeout]);
  clearTimeout(timer!);
  if (race === PENDING) {
    // GP4a: this response returns before the generation settles.
    // Named so the ADR-0017 misused-Promise guard sees it held: keepAlive owns it.
    const settling = settlingOf(slug, entry);
    (opts.keepAlive ?? keepAliveAfterResponse)(settling);
    return { status: "pending" };
  }
  return race;
}

async function runGeneration(
  slug: string,
  record: ProspectRecord,
  roots: StoreRoots,
  stockPort: StockLibraryPort | null,
  photos: FirstGenerationPhotoDeps | null,
): Promise<Settled> {
  // The re-read described at the in-flight map: a generation that settled
  // between this request's store reads and its map lookup is served, not
  // repeated.
  const settledFailure = await readFailure(slug, roots);
  if (settledFailure) return { status: "failed", failure: settledFailure };
  const settled = await readStoredSite(slug, roots);
  if (settled) return { status: "ready", pages: settled.pages, generation: settled.generation };

  const startedAt = new Date();
  const { channel } = ensureModelsProvider();

  let ready: Extract<Settled, { status: "ready" }>;
  let served: ServedSite | null;
  try {
    await beginGeneration(slug, { channel, startedAt: startedAt.toISOString() }, roots);
    // GP1 to GP3: offered only here, on a first generation, for a claimed
    // tenant whose photos-up email can be sent, from live rows. Never throws;
    // a miss builds without photos.
    const offer = photos ? await offerFirstGenerationPhotos(slug, photos) : null;
    // The build is the store-free candidate (`./candidate.ts`, ADR-0023
    // decision 2); this function adds the writes that make it the served
    // site, or the recorded failure.
    const candidate = await buildCandidate({
      slug,
      record,
      stockPort,
      channel,
      startedAt,
      tier: await planTierFor(slug),
      ...(offer?.kind === "offered" ? { ownerPhotos: offer.source } : {}),
    });

    if (candidate.status === "qa_failed") {
      // Nothing is written to `pages.json`: a failed gate is a failed
      // generation, recorded as such.
      await writeFailure(slug, candidate.failure, roots);
      // Issue #57: a failed generation reaches ops, at most once an hour.
      await alertProductionError({ failure: "generation", route: "/sites/generate", slug, error: "qa_failed" });
      return { status: "failed", failure: candidate.failure };
    }

    const { pages, generation } = candidate.site;
    await writeStoredSite(slug, candidate.site, roots);
    // Insert if absent: if another writer got there first, its site is the
    // one that serves, and this response serves it too.
    served = await readServedSite(slug, roots);
    ready = served ? { status: "ready", pages: served.pages, generation: served.generation } : { status: "ready", pages, generation };
  } catch (err) {
    // CR #66 v6 (d): the time to the failure, and the model spend when the
    // run that threw carried it (`spendOfError`). A failure before any model
    // call carries no spend, and records none.
    const failedAt = new Date();
    const spentUsd = spendOfError(err);
    const failure: FailureRecord = {
      error: err instanceof Error ? err.message : String(err),
      at: failedAt.toISOString(),
      ms: Math.max(0, failedAt.getTime() - startedAt.getTime()),
      ...(spentUsd !== undefined ? { costUsd: spentUsd } : {}),
    };
    await writeFailure(slug, failure, roots);
    await alertProductionError({ failure: "generation", route: "/sites/generate", slug, error: err });
    return { status: "failed", failure };
  }

  // GP4: the promote finishes whatever owner change the served version
  // carries, whoever wrote it, awaited here and outside the try above, so its
  // throw or refusal can never be written as this generation's failure.
  // `finishFirstGenerationPhotos` never throws.
  if (photos) await finishFirstGenerationPhotos(slug, served, photos);
  return ready;
}
