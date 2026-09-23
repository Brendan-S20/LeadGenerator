import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scanText } from "@/lib/compliance/maps-content-scan";
import { CandidatesFile, DiscoverResult } from "@/lib/schemas/discover";
import { MapsContentInCrawlError } from "./discover";

/**
 * Lands a DISCOVER result at `data/prospects/<slug>/candidates.json`.
 *
 * The caller supplies the slug. This module never reads `public.leads`, never
 * reads Supabase, and never sees the URL the crawl started from: it receives a
 * `DiscoverResult`, which by construction carries the registered domain and
 * page paths in its log and full page URLs only as per-field provenance on
 * candidates (INV-23 requires the source URL per field).
 *
 * The file is re-validated against the schema and re-scanned for Maps content
 * immediately before the write, so a result assembled by hand, or edited after
 * `discover` returned it, cannot reach disk carrying either prose or a Maps
 * marker. The directory is gitignored and scanned by
 * `fixture-provenance.test.ts` on every run as well; this is the check at the
 * moment of writing, that one is the check at rest.
 *
 * A candidates file is not a prospect record. `data/prospects/README.md`: a
 * directory with no `facts.json` is not a record, and nothing here writes one.
 * Candidates become facts only through CONFIRM.
 */

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function defaultProspectsRoot(): string {
  return process.env.NORTHLIGHT_PROSPECTS_DIR ?? join(process.cwd(), "data/prospects");
}

export class InvalidSlugError extends Error {
  constructor() {
    super("Prospect slug must be lowercase letters, digits and hyphens, 1 to 64 characters.");
    this.name = "InvalidSlugError";
  }
}

export function candidatesPath(slug: string, root = defaultProspectsRoot()): string {
  if (!SLUG.test(slug)) throw new InvalidSlugError();
  return join(root, slug, "candidates.json");
}

export class NoCandidatesError extends Error {
  constructor() {
    // Compliance merge condition F3, 2026-09-23: a crawl that admitted zero
    // candidates persists nothing, because the file would then carry only
    // the lead's domain, which is the pointer itself (INV-22 pointer
    // ruling). The prospect is simply dropped.
    super("DISCOVER produced no candidates; nothing is written for this origin.");
    this.name = "NoCandidatesError";
  }
}

export function writeCandidates(slug: string, result: DiscoverResult, root = defaultProspectsRoot()): string {
  const path = candidatesPath(slug, root);
  const checked = DiscoverResult.parse(result);
  if (checked.candidates.length === 0) throw new NoCandidatesError();
  const file: CandidatesFile = CandidatesFile.parse({
    schemaVersion: 1,
    slug,
    domain: checked.domain,
    candidates: checked.candidates,
    log: checked.log,
  });
  const text = `${JSON.stringify(file, null, 2)}\n`;
  const hits = scanText(text, `data/prospects/${slug}/candidates.json`);
  if (hits.length > 0) throw new MapsContentInCrawlError(hits);

  mkdirSync(join(root, slug), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, path);
  return path;
}

/** Null when absent. A file that fails the schema throws: that is an operator error worth surfacing. */
export function readCandidates(slug: string, root = defaultProspectsRoot()): CandidatesFile | null {
  const path = candidatesPath(slug, root);
  if (!existsSync(path)) return null;
  return CandidatesFile.parse(JSON.parse(readFileSync(path, "utf8")));
}
