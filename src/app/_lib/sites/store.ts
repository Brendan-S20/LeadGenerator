import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { join } from "node:path";
import type { BusinessFacts, ProofFeed } from "@/lib/schemas/site";
import type { Finding } from "@/lib/pipeline/qa";
import type { PackId } from "@/lib/industry/packs";
import type { RegenerateDiscard, RegenerateDiscardReason } from "@/lib/providers/db/types";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import * as files from "./files";
import { factsDigest, type StoredSiteInputs } from "./inputs";
import * as postgres from "./postgres";
import { pinnedRecord, refuseWriteWhilePinned } from "./served-facts";

/**
 * The prospect store and the site store behind generate-on-request. Sprint
 * 2026-09-21-d; backing made switchable in sprint 2026-09-23-l (ADR-0017).
 *
 * Every function here keeps the name, arguments and result shape it had as a
 * file store, and returns a Promise in both backends, because the postgres
 * backend is async and a caller must not care which one it is talking to.
 * `DATA_BACKEND` (see `../data-backend.ts`) is read once, when this module
 * loads. The `roots` argument is the files backend's configuration and is
 * ignored in postgres mode.
 *
 * ## files (`DATA_BACKEND` unset or `files`), `./files.ts`
 * Two plain directories, gitignored, read and written only from Node (never
 * the Edge middleware). Roots are overridable through
 * `NORTHLIGHT_PROSPECTS_DIR` and `NORTHLIGHT_SITES_DIR` so tests never write
 * into the tracked `data/` directory.
 *
 * MULTI-INSTANCE WARNING, ADR-0012 decision 5: this backend must never reach
 * a multi-instance deployment. Instances do not share a filesystem, so one
 * instance's write may never become visible to another's read. The files
 * backend refuses to load on Vercel for that reason (ADR-0017 decision 2).
 *
 * `data/prospects/<slug>/`, the operator's input:
 *   - `facts.json`, required: `BusinessFacts`.
 *   - `proof.json`, optional: a `ProofFeed`, loaded through the pipeline's own
 *     `loadFixtureProof`, so live Business Profile content refuses to sit on
 *     disk here. INV-21, INV-22.
 *   - `meta.json`, optional: `{ "seed": "..." }`, the ADR-0010 seed override.
 *   - `plan.json`, optional: a recorded `SitePlan`, read only for its pack id.
 *   - `vertical.json`, optional: `{ "pack": "<pack id>" }`, the files
 *     backend's `tenants.vertical` (issue #221).
 * A slug with no `facts.json` is not a record: `loadProspect` returns `null`
 * and the caller renders the same 404 an unshared slug gets.
 *
 * `data/sites/<slug>/`, the generation output, immutable once written:
 *   - `pages.json`: `{ "<path>": "<full rendered document>" }`.
 *   - `generation.json`: channel, cost, duration and the QA report. Written
 *     last, because its presence is the "this slug is done" signal.
 *   - `failure.json`: written instead when generation does not produce a site.
 *   - `generating.json`: the recorded "a generation started" status, removed
 *     when either outcome is written.
 *   - `inputs.json`: what the pages were rendered from (`./inputs.ts`),
 *     written before `pages.json`; absent for a site stored without them.
 *   - `superseded/<stamp>-<ref>/`: each version a promote replaced, whole.
 *   - `promote-failure.json`: the latest promote that failed its gate, never
 *     read as the slug's generation failure.
 *   - `regenerate-discard.json`: the latest regenerate candidate that was
 *     built and not swapped in (ADR-0023 decision 4), with its spend. Never
 *     `failure.json`, and never read by generate-on-request.
 *   - `promote.lock`: held while a promote swaps files.
 *
 * ## postgres (`DATA_BACKEND=postgres`), `./postgres.ts`
 * The prospect is a `tenants` row in status `preview` (ADR-0014); a site is a
 * `sites` row with its `site_pages`. The column mapping is in that module.
 *
 * ## Both
 * Immutability holds in the store, not only in the caller: `writeStoredSite`
 * is insert-if-absent, so a finished site is never replaced (ADR-0012
 * decision 2, INV-20). Regenerating is an operator act: delete the slug's
 * site directory (files) or its `sites` rows (postgres). The one exception is
 * `promoteServedSite`, the owner photo re-dress (ADR-0019 decision 6): a
 * compare-and-set swap to a new version rebuilt from the stored inputs with
 * no model call, run only by the approve CLI, never by a request.
 */

const BACKEND = selectDataBackend();

export interface StoreRoots {
  prospectsRoot: string;
  sitesRoot: string;
}

export function defaultRoots(): StoreRoots {
  return {
    prospectsRoot: process.env.NORTHLIGHT_PROSPECTS_DIR ?? join(process.cwd(), "data/prospects"),
    sitesRoot: process.env.NORTHLIGHT_SITES_DIR ?? join(process.cwd(), "data/sites"),
  };
}

export interface ProspectRecord {
  slug: string;
  facts: BusinessFacts;
  proof?: ProofFeed;
  seed?: string;
  /**
   * The industry pack the tenant record names (`tenants.vertical`), when it is
   * one of ours. Generation pins PLAN to it. Absent for a tenant with no
   * vertical, where the model picks, as before.
   * `saveProspect` writes it when set and leaves a recorded one alone when
   * absent (issue #221); the files backend holds it in `vertical.json`.
   */
  vertical?: PackId;
  /**
   * The /start request (`trade_intake_requests.id`) this tenant was made from
   * (0069, `tenants.intake_request_id`). Written when the tenant row is
   * created and never changed after; the files backend ignores it.
   */
  intakeRequestId?: string;
}

export interface GenerationRecord {
  channel: string;
  costUsd: number;
  ms: number;
  startedAt: string;
  finishedAt: string;
  qa: {
    passed: boolean;
    metrics: { words: number; readingGrade: number; sections: number };
    findings: Finding[];
  };
}

export interface FailureRecord {
  error: string;
  at: string;
  /** Present only when the cause was the QA gate rather than an exception. */
  qa?: { findings: Finding[] };
  /**
   * What the failed attempt spent, when known (CR #66 v6): the model spend
   * and the time to the failure. Stored in `sites.gen_cost_usd` and
   * `sites.gen_ms` on postgres, as a ready row's are. A crash before any
   * model call, or one whose spend is unknown, leaves `costUsd` out.
   */
  costUsd?: number;
  ms?: number;
}

export interface StoredSite {
  pages: Record<string, string>;
  generation: GenerationRecord;
  /**
   * What the pages were rendered from (`./inputs.ts`). Optional on write, so
   * an ops fixture or a script that holds only documents still writes one;
   * a site stored without inputs cannot be promoted.
   */
  inputs?: StoredSiteInputs;
}

/** The served version, as the promote reads it. `ref` is the compare-and-set key. */
export interface ServedSite {
  ref: string;
  pages: Record<string, string>;
  generation: GenerationRecord;
  /** Null for a site stored before inputs existed, or with inputs that no longer parse. */
  inputs: StoredSiteInputs | null;
}

export interface PromoteInput {
  /** The `ref` of the served version this promote was built from. */
  replaces: string;
  site: StoredSite & { inputs: StoredSiteInputs };
}

/**
 * `createdAt` is when the promoted version was recorded: the new row's
 * `created_at` (postgres), the time of the swap (files). The G1 notice's
 * `{rebuilt_on}` is read from it (docs/03 INV-28, ruling 2026-09-27).
 */
export type PromoteResult = { outcome: "promoted"; ref: string; createdAt: string } | { outcome: "stale" };

/**
 * A paid tenant's unpublished fact-edit draft (INV-9, ruled 2026-10-29,
 * Option 1; ADR-0041): built beside the served site from facts the owner has
 * not confirmed yet, never served, promoted only after the owner confirms.
 * `basedOn` is the served ref it was built beside: once something else is
 * swapped in, the draft is stale and is never promoted.
 */
export interface FactDraft {
  readonly ref: string;
  readonly basedOn: string;
  readonly pages: Record<string, string>;
  /** The candidate's own generation record, its channel included. */
  readonly generation: GenerationRecord;
  /** Null when the stored inputs do not parse: such a draft is never current. */
  readonly inputs: StoredSiteInputs | null;
  readonly createdAt: string;
}

export interface FactDraftInput {
  readonly basedOn: string;
  readonly site: StoredSite & { inputs: StoredSiteInputs };
}

/** A discarded regenerate candidate (ADR-0023 decision 4): the db provider's shape, in both backends. */
export type RegenerateDiscardRecord = RegenerateDiscard;

/** The latest discarded regenerate, as the console reads it. */
export interface RegenerateDiscardView {
  /** Null only for a record this code cannot read the reason of. */
  readonly reason: RegenerateDiscardReason | null;
  readonly detail: string | null;
  readonly costUsd: number | null;
  readonly ms: number | null;
  /** When the candidate finished. */
  readonly at: string;
}

/** A promote that failed its gate: what, when, and which photos it was trying to place. */
export interface PromoteFailureRecord {
  error: string;
  at: string;
  findings: Finding[];
  mediaIds: string[];
}

/** What `beginGeneration` records when a generation starts. */
export interface GenerationStart {
  channel: string;
  startedAt: string;
}

/** Reads one prospect record. `null` means no record, not a bad one: a bad
 * one (facts that fail the schema) throws, because that is an operator error
 * worth surfacing, not a 404 indistinguishable from "nobody built this yet". */
export async function loadProspect(slug: string, roots: StoreRoots = defaultRoots()): Promise<ProspectRecord | null> {
  const record = BACKEND === "files" ? files.loadProspect(slug, roots) : await postgres.loadProspect(storeDb(), slug);
  return pinnedRecord(record);
}

/** Writes one prospect record, creating it or overwriting its prospect-stage
 * fields. Validates facts and proof exactly as `loadProspect` does. */
export async function saveProspect(record: ProspectRecord, roots: StoreRoots = defaultRoots()): Promise<void> {
  // SG1: a made-up sample never enters the tenant store (docs/03 INV-10, sprint kk).
  refuseSampleTenant(record.slug, "tenant_store", record.facts);
  refuseWriteWhilePinned(record.slug);
  await keepServedVersionUp(record, roots);
  if (BACKEND === "files") files.saveProspect(record, roots);
  else await postgres.saveProspect(storeDb(), record);
}

/**
 * Issue #520 follow-up: a version stored before #520 carries no `builtFacts`,
 * so the first fact change saved over it took the live site down (404) until
 * the owner confirmed a new draft. Before such a change is written, while the
 * stored facts are still the ones the served version was built from (its
 * `factsSha256`), those facts are recorded on the served version as its
 * `builtFacts`. The public host then keeps serving it, unchanged, until the
 * owner confirms. A failure here fails the save: nothing is written, and the
 * live site stays as it was.
 */
async function keepServedVersionUp(record: ProspectRecord, roots: StoreRoots): Promise<void> {
  const served = await readServedSite(record.slug, roots);
  const inputs = served?.inputs;
  if (!served || !inputs || inputs.builtFacts) return;
  if (factsDigest(record.facts) === inputs.factsSha256) return;
  const stored = BACKEND === "files" ? files.loadProspect(record.slug, roots) : await postgres.loadProspect(storeDb(), record.slug);
  if (!stored || factsDigest(stored.facts) !== inputs.factsSha256) return;
  const args = { ref: served.ref, factsSha256: inputs.factsSha256, builtFacts: stored.facts };
  if (BACKEND === "files") files.stampBuiltFacts(record.slug, args, roots);
  else await postgres.stampBuiltFacts(storeDb(), record.slug, args);
}

/**
 * Records that the preview link was emailed to the owner: `tenants.preview_sent_at`
 * (0004), set once, to the first send. Returns "first" when this call set it,
 * "again" when an earlier send already had, and "unrecorded" on the files
 * backend (no such column) or when the tenant row is missing.
 */
export async function markPreviewSent(slug: string, at: Date = new Date()): Promise<"first" | "again" | "unrecorded"> {
  if (BACKEND === "files") return "unrecorded";
  return postgres.markPreviewSent(storeDb(), slug, at);
}

/** Every prospect slug the store holds, sorted. The operator console's list. */
export async function listProspectSlugs(roots: StoreRoots = defaultRoots()): Promise<string[]> {
  return BACKEND === "files" ? files.listProspectSlugs(roots) : postgres.listProspectSlugs(storeDb());
}

/** The recorded industry pack id for a prospect, or null when none is recorded. */
export async function loadProspectVertical(slug: string, roots: StoreRoots = defaultRoots()): Promise<string | null> {
  return BACKEND === "files" ? files.loadProspectVertical(slug, roots) : postgres.loadProspectVertical(storeDb(), slug);
}

/**
 * Records the industry pack on an existing prospect and touches nothing else
 * (issue #221): `tenants.vertical` (postgres) or `vertical.json` (files). The
 * caller checks the pack id and who may set it; this only writes.
 */
export async function saveProspectVertical(slug: string, pack: PackId, roots: StoreRoots = defaultRoots()): Promise<void> {
  refuseSampleTenant(slug, "tenant_store");
  if (BACKEND === "files") files.saveProspectVertical(slug, pack, roots);
  else await postgres.saveProspectVertical(storeDb(), slug, pack);
}

export async function readStoredSite(slug: string, roots: StoreRoots = defaultRoots()): Promise<StoredSite | null> {
  return BACKEND === "files" ? files.readStoredSite(slug, roots) : postgres.readStoredSite(storeDb(), slug);
}

/** Insert if absent: when a finished site already exists this writes nothing. */
export async function writeStoredSite(slug: string, site: StoredSite, roots: StoreRoots = defaultRoots()): Promise<void> {
  // SG1: no site is stored under a sample's slug; samples render on /samples only.
  refuseSampleTenant(slug, "tenant_store");
  if (BACKEND === "files") files.writeStoredSite(slug, site, roots);
  else await postgres.writeStoredSite(storeDb(), slug, site);
}

export async function readFailure(slug: string, roots: StoreRoots = defaultRoots()): Promise<FailureRecord | null> {
  return BACKEND === "files" ? files.readFailure(slug, roots) : postgres.readFailure(storeDb(), slug);
}

export async function writeFailure(slug: string, failure: FailureRecord, roots: StoreRoots = defaultRoots()): Promise<void> {
  if (BACKEND === "files") files.writeFailure(slug, failure, roots);
  else await postgres.writeFailure(storeDb(), slug, failure);
}

/**
 * The served version with its stored inputs and compare-and-set ref, or null
 * when nothing is served. Postgres: `SitePromoteNotWiredError` until the db
 * provider carries the promote table (`./promote-tables.ts`).
 */
export async function readServedSite(slug: string, roots: StoreRoots = defaultRoots()): Promise<ServedSite | null> {
  return BACKEND === "files" ? files.readServedSite(slug, roots) : postgres.readServedSite(storeDb(), slug);
}

/**
 * The one sanctioned replacement of a served site (ADR-0019 decision 6):
 * `stale` when `replaces` is no longer what is served, and nothing changes.
 */
export async function promoteServedSite(slug: string, args: PromoteInput, roots: StoreRoots = defaultRoots()): Promise<PromoteResult> {
  // SG1: a sample is never published or re-dressed.
  refuseSampleTenant(slug, "publish");
  const result = await (BACKEND === "files" ? files.promoteServedSite(slug, args, roots) : postgres.promoteServedSite(storeDb(), slug, args));
  // Issue #283: a promote (a #257 photo swap, a withdrawal, a regenerate) changes what the
  // public page says, so the edge's copy of it is deleted at once.
  await purgeTenantCache(slug);
  return result;
}

/** Records a promote that failed its gate. Never touches what is served, and never reads as the slug's generation failure. */
export async function recordPromoteFailure(slug: string, failure: PromoteFailureRecord, roots: StoreRoots = defaultRoots()): Promise<void> {
  if (BACKEND === "files") files.recordPromoteFailure(slug, failure, roots);
  else await postgres.recordPromoteFailure(storeDb(), slug, failure);
}

/**
 * Records a regenerate candidate that was built and not swapped in (ADR-0023
 * decision 4). Never touches what is served and is never read as the slug's
 * generation failure: files mode writes `regenerate-discard.json` (never
 * `failure.json`); postgres writes the marked `regenerate_discarded` row.
 */
export async function recordRegenerateDiscard(slug: string, discard: RegenerateDiscardRecord, roots: StoreRoots = defaultRoots()): Promise<void> {
  if (BACKEND === "files") files.recordRegenerateDiscard(slug, discard, roots);
  else await postgres.recordRegenerateDiscard(storeDb(), slug, discard);
}

/**
 * The latest discarded regenerate, or null. Files: `regenerate-discard.json`,
 * the latest one. Postgres: the tenant's newest row when it is a discard, so
 * a version written after it (a swap, a photo promote) hides it.
 */
export async function readRegenerateDiscard(slug: string, roots: StoreRoots = defaultRoots()): Promise<RegenerateDiscardView | null> {
  return BACKEND === "files" ? files.readRegenerateDiscard(slug, roots) : postgres.readRegenerateDiscard(storeDb(), slug);
}

/**
 * Records an unpublished fact-edit draft (ADR-0041). Never touches what is
 * served: files mode writes `draft/` beside the served files, postgres the
 * marked `fact_edit_draft` row with its pages. A later draft replaces it.
 */
export async function writeFactDraft(slug: string, draft: FactDraftInput, roots: StoreRoots = defaultRoots()): Promise<FactDraft> {
  refuseSampleTenant(slug, "tenant_store");
  return BACKEND === "files" ? files.writeFactDraft(slug, draft, roots) : postgres.writeFactDraft(storeDb(), slug, draft);
}

/** The latest fact-edit draft, current or stale, or null. */
export async function readFactDraft(slug: string, roots: StoreRoots = defaultRoots()): Promise<FactDraft | null> {
  return BACKEND === "files" ? files.readFactDraft(slug, roots) : postgres.readFactDraft(storeDb(), slug);
}

/** Records that a generation for this slug started. */
export async function beginGeneration(slug: string, start: GenerationStart, roots: StoreRoots = defaultRoots()): Promise<void> {
  if (BACKEND === "files") files.beginGeneration(slug, start, roots);
  else await postgres.beginGeneration(storeDb(), slug, start);
}

/** True while a started generation has written neither a site nor a failure. */
export async function isGenerating(slug: string, roots: StoreRoots = defaultRoots()): Promise<boolean> {
  return BACKEND === "files" ? files.isGenerating(slug, roots) : postgres.isGenerating(storeDb(), slug);
}
