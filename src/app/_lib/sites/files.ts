import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts, FixtureProofFeed, SitePlan } from "@/lib/schemas/site";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { REGENERATE_DISCARD_REASONS, type RegenerateDiscardReason } from "@/lib/providers/db/types";
import { parseStoredInputs } from "./inputs";
import type {
  FactDraft,
  FactDraftInput,
  FailureRecord,
  GenerationRecord,
  GenerationStart,
  PromoteFailureRecord,
  PromoteInput,
  PromoteResult,
  ProspectRecord,
  RegenerateDiscardRecord,
  RegenerateDiscardView,
  ServedSite,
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
  // SG1: a flagged record in the store is refused on read, not served.
  refuseSampleTenant(slug, "tenant_store", facts);
  const proof = loadFixtureProof(dir);
  const seed = readSeed(dir);
  const vertical = readVertical(dir);

  return { slug, facts, proof, ...(seed ? { seed } : {}), ...(vertical ? { vertical } : {}) };
}

/**
 * `vertical.json`, `{ "pack": "<pack id>" }`: the files backend's
 * `tenants.vertical` (issue #221). Written by `saveProspect` when the record
 * names a pack; a value that is not one of our packs reads as none.
 */
function readVertical(dir: string): PackId | undefined {
  const file = join(dir, "vertical.json");
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { pack?: unknown };
    return typeof raw.pack === "string" && (PACK_IDS as readonly string[]).includes(raw.pack) ? (raw.pack as PackId) : undefined;
  } catch {
    return undefined;
  }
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
  // As postgres: a record with no vertical leaves a recorded one alone.
  if (record.vertical) writeFileSync(join(dir, "vertical.json"), JSON.stringify({ pack: record.vertical }, null, 2), "utf8");
}

/** Writes `vertical.json` beside an existing record's `facts.json`. Throws when there is no record. */
export function saveProspectVertical(slug: string, pack: PackId, roots: StoreRoots): void {
  const dir = join(roots.prospectsRoot, slug);
  if (!existsSync(join(dir, "facts.json"))) throw new Error(`No prospect record for ${slug}.`);
  writeFileSync(join(dir, "vertical.json"), JSON.stringify({ pack }, null, 2), "utf8");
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
  if (!existsSync(file)) return readVertical(join(roots.prospectsRoot, slug)) ?? null;
  try {
    const parsed = SitePlan.safeParse(JSON.parse(readFileSync(file, "utf8")) as unknown);
    if (parsed.success) return parsed.data.pack;
  } catch {
    // fall through to vertical.json
  }
  return readVertical(join(roots.prospectsRoot, slug)) ?? null;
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
  // The inputs first: a finished site's inputs are never missing once
  // generation.json says it is finished (see `./inputs.ts`).
  if (site.inputs) writeFileSync(join(dir, "inputs.json"), JSON.stringify(site.inputs), "utf8");
  else rmSync(join(dir, "inputs.json"), { force: true });
  writeFileSync(join(dir, "pages.json"), JSON.stringify(site.pages), "utf8");
  // generation.json last, deliberately: see the facade's module comment on
  // why its presence is what "finished" means.
  writeFileSync(join(dir, "generation.json"), JSON.stringify(site.generation, null, 2), "utf8");
  rmSync(join(dir, "generating.json"), { force: true });
  return true;
}

// ------------------------------------------------------------ the promote
//
// ADR-0019 decision 6: the one sanctioned replacement of a served site.
// Files mode keeps one served version per slug directory, so "insert the new
// ready version and supersede the old" is: copy the served files into
// `superseded/<stamp>-<ref>/`, then move the new files into place one at a
// time by rename, `generation.json` last. A reader never finds the slug
// without a site: each rename replaces a file atomically, and the directory
// always holds a complete pages.json and generation.json. The compare-and-set
// is the `ref`, a digest of the served pages and generation record, checked
// again under a lock file after the new version is rendered and gated.
// Single-host by construction (the files backend refuses on Vercel); the lock
// covers two local processes, an operator's two terminals.

function fileRef(dir: string): string | null {
  const pagesFile = join(dir, "pages.json");
  const generationFile = join(dir, "generation.json");
  if (!existsSync(pagesFile) || !existsSync(generationFile)) return null;
  return createHash("sha256")
    .update(readFileSync(pagesFile))
    .update("\n")
    .update(readFileSync(generationFile))
    .digest("hex");
}

export function readServedSite(slug: string, roots: StoreRoots): ServedSite | null {
  const dir = siteDir(slug, roots);
  const site = readStoredSite(slug, roots);
  const ref = fileRef(dir);
  if (!site || !ref) return null;
  const inputsFile = join(dir, "inputs.json");
  const inputs = existsSync(inputsFile) ? parseStoredInputs(JSON.parse(readFileSync(inputsFile, "utf8")) as unknown) : null;
  return { ref, pages: site.pages, generation: site.generation, inputs };
}

/** `stampBuiltFacts` for the files backend: `inputs.json` only, so the served ref (pages and generation) is unchanged. */
export function stampBuiltFacts(slug: string, args: { ref: string; factsSha256: string; builtFacts: BusinessFacts }, roots: StoreRoots): boolean {
  const dir = siteDir(slug, roots);
  const inputsFile = join(dir, "inputs.json");
  if (fileRef(dir) !== args.ref || !existsSync(inputsFile)) return false;
  const inputs = JSON.parse(readFileSync(inputsFile, "utf8")) as Record<string, unknown>;
  if (inputs["factsSha256"] !== args.factsSha256 || inputs["builtFacts"] !== undefined) return false;
  writeAtomically(inputsFile, JSON.stringify({ ...inputs, builtFacts: args.builtFacts }));
  return true;
}

function writeAtomically(file: string, body: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, file);
}

export function promoteServedSite(slug: string, args: PromoteInput, roots: StoreRoots): PromoteResult {
  const dir = siteDir(slug, roots);
  if (!existsSync(dir)) return { outcome: "stale" };
  const lock = join(dir, "promote.lock");
  try {
    writeFileSync(lock, String(process.pid), { encoding: "utf8", flag: "wx" });
  } catch {
    // Another promote holds the slug. Its result is the one that serves; this
    // caller's approval stands and a re-run retries.
    return { outcome: "stale" };
  }
  try {
    const current = fileRef(dir);
    if (current === null || current !== args.replaces) return { outcome: "stale" };

    const archive = join(dir, "superseded", `${new Date().toISOString().replace(/[:.]/g, "-")}-${current.slice(0, 12)}`);
    mkdirSync(archive, { recursive: true });
    for (const name of ["inputs.json", "pages.json", "generation.json"]) {
      const from = join(dir, name);
      if (existsSync(from)) copyFileSync(from, join(archive, name));
    }

    const createdAt = new Date().toISOString();
    writeAtomically(join(dir, "inputs.json"), JSON.stringify(args.site.inputs));
    writeAtomically(join(dir, "pages.json"), JSON.stringify(args.site.pages));
    writeAtomically(join(dir, "generation.json"), JSON.stringify(args.site.generation, null, 2));
    rmSync(join(dir, "promote-failure.json"), { force: true });
    const ref = fileRef(dir);
    if (!ref) throw new Error(`Promote of ${slug} left no readable site; restore from ${archive}.`);
    return { outcome: "promoted", ref, createdAt };
  } finally {
    rmSync(lock, { force: true });
  }
}

// ------------------------------------------------------- the fact-edit draft
//
// ADR-0041: `draft/` beside the served files, never read by the request path
// or generate-on-request. `draft.json` (the served ref it was built beside and
// when) is written last, so a draft without it is a write in progress. The
// draft's own ref is a digest of its files, like the served ref.

export function writeFactDraft(slug: string, draft: FactDraftInput, roots: StoreRoots): FactDraft {
  const dir = join(siteDir(slug, roots), "draft");
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, "draft.json"), { force: true });
  const createdAt = new Date().toISOString();
  writeAtomically(join(dir, "inputs.json"), JSON.stringify(draft.site.inputs));
  writeAtomically(join(dir, "pages.json"), JSON.stringify(draft.site.pages));
  writeAtomically(join(dir, "generation.json"), JSON.stringify(draft.site.generation, null, 2));
  writeAtomically(join(dir, "draft.json"), JSON.stringify({ basedOn: draft.basedOn, createdAt }));
  const written = readFactDraft(slug, roots);
  if (!written) throw new Error(`The draft for ${slug} was not readable after its write.`);
  return written;
}

export function readFactDraft(slug: string, roots: StoreRoots): FactDraft | null {
  const dir = join(siteDir(slug, roots), "draft");
  const metaFile = join(dir, "draft.json");
  const ref = fileRef(dir);
  if (!existsSync(metaFile) || !ref) return null;
  const meta = JSON.parse(readFileSync(metaFile, "utf8")) as { basedOn?: unknown; createdAt?: unknown };
  if (typeof meta.basedOn !== "string" || typeof meta.createdAt !== "string") return null;
  const inputsFile = join(dir, "inputs.json");
  const inputs = existsSync(inputsFile) ? parseStoredInputs(JSON.parse(readFileSync(inputsFile, "utf8")) as unknown) : null;
  return {
    ref: createHash("sha256").update(ref).update("\n").update(readFileSync(metaFile)).digest("hex"),
    basedOn: meta.basedOn,
    pages: JSON.parse(readFileSync(join(dir, "pages.json"), "utf8")) as Record<string, string>,
    generation: JSON.parse(readFileSync(join(dir, "generation.json"), "utf8")) as GenerationRecord,
    inputs,
    createdAt: meta.createdAt,
  };
}

/**
 * A promote that failed its gate. Its own file, never `failure.json`: a
 * failure.json is what stops a slug from serving (generate.ts reads it
 * first), and a failed promote must leave the served site exactly as it was.
 * The latest failure only; a later success removes it.
 */
export function recordPromoteFailure(slug: string, failure: PromoteFailureRecord, roots: StoreRoots): void {
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeAtomically(join(dir, "promote-failure.json"), JSON.stringify(failure, null, 2));
}

export function readPromoteFailure(slug: string, roots: StoreRoots): PromoteFailureRecord | null {
  const file = join(siteDir(slug, roots), "promote-failure.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as PromoteFailureRecord;
}

/**
 * A regenerate candidate that was built and not swapped in (ADR-0023
 * decision 4). Its own file, never `failure.json`, for the reason
 * `recordPromoteFailure` gives: generate-on-request reads `failure.json`
 * first and would serve it in place of the site. The latest discard only.
 */
export function recordRegenerateDiscard(slug: string, discard: RegenerateDiscardRecord, roots: StoreRoots): void {
  const dir = siteDir(slug, roots);
  mkdirSync(dir, { recursive: true });
  writeAtomically(join(dir, "regenerate-discard.json"), JSON.stringify(discard, null, 2));
}

export function readRegenerateDiscard(slug: string, roots: StoreRoots): RegenerateDiscardView | null {
  const file = join(siteDir(slug, roots), "regenerate-discard.json");
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Record<keyof RegenerateDiscardRecord, unknown>>;
  const reason = (REGENERATE_DISCARD_REASONS as readonly unknown[]).includes(raw.reason) ? (raw.reason as RegenerateDiscardReason) : null;
  return {
    reason,
    detail: typeof raw.detail === "string" ? raw.detail : null,
    costUsd: typeof raw.costUsd === "number" ? raw.costUsd : null,
    ms: typeof raw.ms === "number" ? raw.ms : null,
    at: typeof raw.finishedAt === "string" ? raw.finishedAt : "",
  };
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
