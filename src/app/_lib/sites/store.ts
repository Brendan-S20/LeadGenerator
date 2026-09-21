import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import type { Finding } from "@/lib/pipeline/qa";

/**
 * The two on-disk stores behind generate-on-request serving. Sprint 2026-09-21-d.
 *
 * MULTI-INSTANCE WARNING, ADR-0012 decision 5, the other half of the boundary
 * generate.ts's in-flight map states: this filesystem store must never reach a
 * multi-instance deployment. On serverless or multi-instance hosting the
 * instances do not share a filesystem, so writeStoredSite's effect may never
 * become visible to another instance's readStoredSite, which is silent,
 * permanent non-coalescence, worse than a race. Phase 2 replaces both stores
 * with the database (ADR-0006's lease for single-flight, durable storage for
 * sites) before anything multi-instance ships. Pointing these roots at a
 * shared volume is not that fix.
 *
 * Phase 1 has no database (ADR-0001's stated gap), so both stores are plain
 * directories, gitignored, read and written only from Node (never the Edge
 * middleware, which cannot touch the filesystem this way). Roots are
 * overridable through `NORTHLIGHT_PROSPECTS_DIR` and `NORTHLIGHT_SITES_DIR` so
 * tests never write into the tracked `data/` directory, mirroring how
 * `CONTROL_DOMAIN` and `TENANT_ROOT_DOMAIN` are overridden in `middleware.ts`.
 *
 * ## The prospect store, `data/prospects/<slug>/`
 * The operator's input. The request path only ever reads it.
 *   - `facts.json`, required: `BusinessFacts`, the exact shape a pipeline
 *     fixture's `facts.json` already uses.
 *   - `proof.json`, optional: a `ProofFeed`, loaded through the pipeline's own
 *     `loadFixtureProof` so a feed carrying live Business Profile content
 *     refuses to sit on disk here the same way it refuses to sit in a
 *     committed fixture. INV-21, INV-22.
 *   - `meta.json`, optional: `{ "seed": "..." }`. Overrides the presentation
 *     seed (ADR-0010) that otherwise defaults to the slug itself.
 * A slug with no `facts.json` is not a record. `loadProspect` returns `null`,
 * and the caller's job is to render the same 404 an unshared slug already gets.
 *
 * ## The site store, `data/sites/<slug>/`
 * The generation output, immutable once written.
 *   - `pages.json`: `{ "<path>": "<full rendered document>" }`, one entry per
 *     page `generateSite` produced. A map rather than one file per page: it
 *     removes any need to sanitize a path into a filename and it lets the
 *     route serve the exact bytes that were written, with no re-render.
 *   - `generation.json`: channel, cost, duration and the QA report. Written
 *     last, after `pages.json` is safely on disk, because its presence is the
 *     "this slug is done" signal `readStoredSite` checks.
 *   - `failure.json`: written instead of the two files above when generation
 *     does not produce a site, QA-failed or crashed alike. `{ error, at }`,
 *     plus `qa` when the cause was the gate rather than an exception.
 * Immutability is enforced by convention, not a lock: `readStoredSite` is the
 * only reader on the request path, `writeStoredSite` is only ever called after
 * `readStoredSite` returned `null` (`generate.ts`'s job), and regenerating a
 * slug is the operator deleting its directory. There is no code path that
 * overwrites a finished site.
 */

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

/** Reads one prospect record. `null` means no record, not a bad one: a bad
 * one (unparseable `facts.json`) throws, because that is an operator error
 * worth surfacing, not a 404 indistinguishable from "nobody built this yet". */
export function loadProspect(slug: string, roots: StoreRoots = defaultRoots()): ProspectRecord | null {
  const dir = join(roots.prospectsRoot, slug);
  const factsFile = join(dir, "facts.json");
  if (!existsSync(factsFile)) return null;

  const facts = BusinessFacts.parse(JSON.parse(readFileSync(factsFile, "utf8")) as unknown);
  const proof = loadFixtureProof(dir);
  const seed = readSeed(dir);

  return seed ? { slug, facts, proof, seed } : { slug, facts, proof };
}

function readSeed(dir: string): string | undefined {
  const file = join(dir, "meta.json");
  if (!existsSync(file)) return undefined;
  const raw = JSON.parse(readFileSync(file, "utf8")) as { seed?: unknown };
  return typeof raw.seed === "string" && raw.seed.length > 0 ? raw.seed : undefined;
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

function siteDir(slug: string, roots: StoreRoots): string {
  return join(roots.sitesRoot, slug);
}

export function readStoredSite(slug: string, roots: StoreRoots = defaultRoots()): StoredSite | null {
  const dir = siteDir(slug, roots);
  const pagesFile = join(dir, "pages.json");
  const generationFile = join(dir, "generation.json");
  // Both files, not one: a directory holding pages.json but not yet
  // generation.json is a write in progress, not a finished site.
  if (!existsSync(pagesFile) || !existsSync(generationFile)) return null;
  return {
    pages: JSON.parse(readFileSync(pagesFile, "utf8")) as Record<string, string>,
    generation: JSON.parse(readFileSync(generationFile, "utf8")) as GenerationRecord,
  };
}

export function writeStoredSite(slug: string, site: StoredSite, roots: StoreRoots = defaultRoots()): void {
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pages.json"), JSON.stringify(site.pages), "utf8");
  // generation.json last, deliberately: see the module comment on why its
  // presence is what "finished" means.
  writeFileSync(join(dir, "generation.json"), JSON.stringify(site.generation, null, 2), "utf8");
}

export function readFailure(slug: string, roots: StoreRoots = defaultRoots()): FailureRecord | null {
  const file = join(siteDir(slug, roots), "failure.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as FailureRecord;
}

export function writeFailure(slug: string, failure: FailureRecord, roots: StoreRoots = defaultRoots()): void {
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "failure.json"), JSON.stringify(failure, null, 2), "utf8");
}
