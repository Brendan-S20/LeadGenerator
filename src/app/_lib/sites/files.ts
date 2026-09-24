import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts, FixtureProofFeed, SitePlan } from "@/lib/schemas/site";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import type {
  FailureRecord,
  GenerationRecord,
  GenerationStart,
  ProspectRecord,
  StoredSite,
  StoreRoots,
} from "./store";

/**
 * The files backend of the prospect and site stores: the Phase 1 layout under
 * `data/prospects/` and `data/sites/`, byte for byte what it was before the
 * swap. The layout, the "generation.json last means done" rule and the
 * multi-instance warning are documented on the facade in `./store.ts`; this
 * module is only the synchronous implementation behind it.
 */

export function loadProspect(slug: string, roots: StoreRoots): ProspectRecord | null {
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

/**
 * The prospect writer. Validates exactly what `loadProspect` validates, before
 * anything touches the disk, so a record this writes is a record that reads.
 * A proof feed carrying `gbp_live` content refuses here as it does on read.
 */
export function saveProspect(record: ProspectRecord, roots: StoreRoots): void {
  const facts = BusinessFacts.parse(record.facts);
  const proof = record.proof === undefined ? undefined : FixtureProofFeed.parse(record.proof);
  const dir = join(roots.prospectsRoot, record.slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "facts.json"), JSON.stringify(facts, null, 2), "utf8");
  if (proof) writeFileSync(join(dir, "proof.json"), JSON.stringify(proof, null, 2), "utf8");
  else rmSync(join(dir, "proof.json"), { force: true });
  if (record.seed) writeFileSync(join(dir, "meta.json"), JSON.stringify({ seed: record.seed }, null, 2), "utf8");
  else rmSync(join(dir, "meta.json"), { force: true });
}

/** Every prospect directory, sorted. A directory without `facts.json` is
 * listed too (it is not a record, and the console says so on its row). */
export function listProspectSlugs(roots: StoreRoots): string[] {
  const dir = roots.prospectsRoot;
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * The industry pack id, from an optional `plan.json` beside `facts.json` (a
 * handoff-channel fixture directory carries one). Null when nothing records a
 * pack. Never inferred from the services list: a guess printed as a fact is
 * what INV-9 exists to prevent, even when the reader is an operator.
 */
export function loadProspectVertical(slug: string, roots: StoreRoots): string | null {
  const file = join(roots.prospectsRoot, slug, "plan.json");
  if (!existsSync(file)) return null;
  try {
    const parsed = SitePlan.safeParse(JSON.parse(readFileSync(file, "utf8")) as unknown);
    return parsed.success ? parsed.data.pack : null;
  } catch {
    return null;
  }
}

function siteDir(slug: string, roots: StoreRoots): string {
  return join(roots.sitesRoot, slug);
}

export function readStoredSite(slug: string, roots: StoreRoots): StoredSite | null {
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

/**
 * Insert if absent: a finished site is never replaced. A second writer (a
 * process that lost a race it could not see) leaves the first site in place,
 * which is ADR-0012 decision 2 and INV-20 held by the store rather than only
 * by the caller's ordering. Returns whether this call wrote the site.
 */
export function writeStoredSite(slug: string, site: StoredSite, roots: StoreRoots): boolean {
  if (readStoredSite(slug, roots)) return false;
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pages.json"), JSON.stringify(site.pages), "utf8");
  // generation.json last, deliberately: see the facade's module comment on
  // why its presence is what "finished" means.
  writeFileSync(join(dir, "generation.json"), JSON.stringify(site.generation, null, 2), "utf8");
  rmSync(join(dir, "generating.json"), { force: true });
  return true;
}

export function readFailure(slug: string, roots: StoreRoots): FailureRecord | null {
  const file = join(siteDir(slug, roots), "failure.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as FailureRecord;
}

export function writeFailure(slug: string, failure: FailureRecord, roots: StoreRoots): void {
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "failure.json"), JSON.stringify(failure, null, 2), "utf8");
  rmSync(join(dir, "generating.json"), { force: true });
}

/**
 * Records that a generation started: `generating.json`, removed when the site
 * or the failure is written. A recorded status rather than an inference from
 * a half-written directory (ADR-0017), so the console and the database agree
 * on what "generating" means.
 */
export function beginGeneration(slug: string, start: GenerationStart, roots: StoreRoots): void {
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "generating.json"), JSON.stringify(start, null, 2), "utf8");
}

export function isGenerating(slug: string, roots: StoreRoots): boolean {
  const dir = siteDir(slug, roots);
  if (!existsSync(join(dir, "generating.json"))) return false;
  return !existsSync(join(dir, "generation.json")) && !existsSync(join(dir, "failure.json"));
}
