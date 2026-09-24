import { join } from "node:path";
import type { BusinessFacts, ProofFeed } from "@/lib/schemas/site";
import type { Finding } from "@/lib/pipeline/qa";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import * as files from "./files";
import * as postgres from "./postgres";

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
 *
 * ## postgres (`DATA_BACKEND=postgres`), `./postgres.ts`
 * The prospect is a `tenants` row in status `preview` (ADR-0014); a site is a
 * `sites` row with its `site_pages`. The column mapping is in that module.
 *
 * ## Both
 * Immutability holds in the store, not only in the caller: `writeStoredSite`
 * is insert-if-absent, so a finished site is never replaced (ADR-0012
 * decision 2, INV-20). Regenerating is an operator act: delete the slug's
 * site directory (files) or its `sites` rows (postgres).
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
}

export interface StoredSite {
  pages: Record<string, string>;
  generation: GenerationRecord;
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
  return BACKEND === "files" ? files.loadProspect(slug, roots) : postgres.loadProspect(storeDb(), slug);
}

/** Writes one prospect record, creating it or overwriting its prospect-stage
 * fields. Validates facts and proof exactly as `loadProspect` does. */
export async function saveProspect(record: ProspectRecord, roots: StoreRoots = defaultRoots()): Promise<void> {
  if (BACKEND === "files") files.saveProspect(record, roots);
  else await postgres.saveProspect(storeDb(), record);
}

/** Every prospect slug the store holds, sorted. The operator console's list. */
export async function listProspectSlugs(roots: StoreRoots = defaultRoots()): Promise<string[]> {
  return BACKEND === "files" ? files.listProspectSlugs(roots) : postgres.listProspectSlugs(storeDb());
}

/** The recorded industry pack id for a prospect, or null when none is recorded. */
export async function loadProspectVertical(slug: string, roots: StoreRoots = defaultRoots()): Promise<string | null> {
  return BACKEND === "files" ? files.loadProspectVertical(slug, roots) : postgres.loadProspectVertical(storeDb(), slug);
}

export async function readStoredSite(slug: string, roots: StoreRoots = defaultRoots()): Promise<StoredSite | null> {
  return BACKEND === "files" ? files.readStoredSite(slug, roots) : postgres.readStoredSite(storeDb(), slug);
}

/** Insert if absent: when a finished site already exists this writes nothing. */
export async function writeStoredSite(slug: string, site: StoredSite, roots: StoreRoots = defaultRoots()): Promise<void> {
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

/** Records that a generation for this slug started. */
export async function beginGeneration(slug: string, start: GenerationStart, roots: StoreRoots = defaultRoots()): Promise<void> {
  if (BACKEND === "files") files.beginGeneration(slug, start, roots);
  else await postgres.beginGeneration(storeDb(), slug, start);
}

/** True while a started generation has written neither a site nor a failure. */
export async function isGenerating(slug: string, roots: StoreRoots = defaultRoots()): Promise<boolean> {
  return BACKEND === "files" ? files.isGenerating(slug, roots) : postgres.isGenerating(storeDb(), slug);
}
