import { existsSync } from "node:fs";
import { candidatesPath, InvalidSlugError, readCandidates } from "@/lib/pipeline/discover/store";
import { loadProspect } from "@/app/_lib/sites/store";
import {
  FACT_FIELDS,
  type CandidatesFile,
  type CrawlPage,
  type ExtractionMethod,
  type FactCandidate,
  type FactField,
  type RefusalReason,
  type RobotsDecision,
} from "@/lib/schemas/discover";
import { listProspects, type ProspectRow } from "./prospects";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * The read side of one prospect's crawl, for `/ops/prospects/<slug>`.
 *
 * The file is read through `readCandidates`, the DISCOVER store's own reader,
 * so this console sees exactly what the pipeline would see and never keeps a
 * second opinion of the schema. Nothing here parses JSON by hand.
 *
 * Two things from the file are never handed to the page, per compliance
 * ruling 2026-09-23d condition 4 ("`sourceUrl` and `domain` are never
 * rendered"): the crawled domain, which is dropped here and has no field on
 * any type this module returns, and the full `sourceUrl`, which is reduced to
 * its path before it leaves this module, the same discipline the crawl log
 * already follows. Refusals arrive as reason codes with no value on them by
 * schema, and are counted rather than listed.
 */

export interface CandidateView {
  /** A rendering of the stored value. Hours objects become "mon tue 07:00 to 17:00". */
  value: string;
  method: ExtractionMethod;
  /** The source page's path only. Never the scheme, host or query. */
  sourcePath: string;
  crawledAt: string;
  expiresAt: string;
}

export interface FieldGroup {
  field: FactField;
  candidates: CandidateView[];
}

export interface PageView {
  path: string;
  outcome: CrawlPage["outcome"];
  status: number | null;
  /** Set when the crawler recorded how it found the page. Older files do not carry it. */
  discoveredVia: string | null;
  bytes: number;
  ms: number;
}

export interface RefusalCount {
  reason: RefusalReason;
  count: number;
  /** Distinct field names refused for this reason, in FACT_FIELDS order. */
  fields: FactField[];
}

export interface CrawlSummary {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  requests: number;
  bytes: number;
  stoppedBy: CandidatesFile["log"]["stoppedBy"];
  userAgent: string;
  robots: RobotsDecision[];
  pages: PageView[];
  refusals: RefusalCount[];
  refusalTotal: number;
}

export type CandidatesView =
  | { status: "absent" }
  /** The file exists and failed to read or parse. `errorName` only, never the message or the bytes. */
  | { status: "error"; errorName: string }
  | {
      status: "ok";
      candidateCount: number;
      /** Fields with at least one candidate, in FACT_FIELDS order. */
      found: FieldGroup[];
      /** Fields the crawl produced nothing for, in FACT_FIELDS order. */
      missing: FactField[];
      crawl: CrawlSummary;
    };

export type ProspectDetail =
  | { status: "not_found" }
  | {
      status: "found";
      slug: string;
      /** The listing's own row, when `facts.json` exists. Null otherwise. */
      prospect: ProspectRow | null;
      candidates: CandidatesView;
    };

/**
 * Loads everything the detail page shows for one slug.
 *
 * `not_found` covers an invalid slug and a slug with neither `facts.json` nor
 * `candidates.json`, deliberately without saying which: the page turns both
 * into the same 404 a missing operator token gets.
 *
 * The slug is checked against the DISCOVER store's own slug rule before any
 * path is joined, which is also what keeps `..` and friends out of the
 * prospect store's `join`.
 */
export async function loadProspectDetail(
  slug: string,
  roots: OpsRoots = defaultOpsRoots(),
): Promise<ProspectDetail> {
  let candidatesFile: string;
  try {
    candidatesFile = candidatesPath(slug, roots.prospectsRoot);
  } catch (err) {
    if (err instanceof InvalidSlugError) return { status: "not_found" };
    throw err;
  }

  const hasFacts = await hasProspectRecord(slug, roots);
  const hasCandidates = existsSync(candidatesFile);
  if (!hasFacts && !hasCandidates) return { status: "not_found" };

  const prospect = hasFacts ? await prospectRow(slug, roots) : null;
  return { status: "found", slug, prospect, candidates: loadCandidatesView(slug, roots) };
}

/**
 * Whether the prospect store holds a record for the slug, readable or not: an
 * unreadable one throws from `loadProspect`, and that still counts, because
 * the listing shows it as an error row. Through the store, so postgres mode
 * asks the database rather than this instance's disk (ADR-0017).
 */
async function hasProspectRecord(slug: string, roots: OpsRoots): Promise<boolean> {
  try {
    return (await loadProspect(slug, { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot })) !== null;
  } catch {
    return true;
  }
}

/**
 * The listing's row for this slug, assembled by the listing's own code so the
 * summary on the detail page can never disagree with the table it links from.
 * The listing is small (one operator, a handful of prospects), so reading it and
 * picking one row is cheaper than a second copy of `row()`.
 */
async function prospectRow(slug: string, roots: OpsRoots): Promise<ProspectRow | null> {
  const rows = await listProspects(roots);
  return rows.find((r) => r.slug === slug) ?? null;
}

export function loadCandidatesView(slug: string, roots: OpsRoots = defaultOpsRoots()): CandidatesView {
  let file: CandidatesFile | null;
  try {
    file = readCandidates(slug, roots.prospectsRoot);
  } catch (err) {
    // The name only. A ZodError's message carries received values, and a
    // SyntaxError's carries a slice of the file; either would put stored
    // bytes on the screen by the back door.
    return { status: "error", errorName: err instanceof Error ? err.name : "UnknownError" };
  }
  if (file === null) return { status: "absent" };
  return { status: "ok", ...present(file) };
}

function present(file: CandidatesFile): Omit<Extract<CandidatesView, { status: "ok" }>, "status"> {
  const byField = new Map<FactField, CandidateView[]>();
  for (const c of file.candidates) {
    const list = byField.get(c.field) ?? [];
    list.push(candidateView(c));
    byField.set(c.field, list);
  }

  const found: FieldGroup[] = [];
  const missing: FactField[] = [];
  for (const field of FACT_FIELDS) {
    const candidates = byField.get(field);
    if (candidates && candidates.length > 0) found.push({ field, candidates });
    else missing.push(field);
  }

  const log = file.log;
  return {
    candidateCount: file.candidates.length,
    found,
    missing,
    crawl: {
      startedAt: log.startedAt,
      finishedAt: log.finishedAt,
      durationMs: log.durationMs,
      requests: log.requests,
      bytes: log.bytes,
      stoppedBy: log.stoppedBy,
      userAgent: log.userAgent,
      robots: log.robots,
      pages: log.pages.map(pageView),
      refusals: refusalCounts(log.refusals),
      refusalTotal: log.refusals.length,
    },
  };
}

function candidateView(c: FactCandidate): CandidateView {
  return {
    value: renderValue(c),
    method: c.method,
    sourcePath: pathOnly(c.sourceUrl),
    crawledAt: c.crawledAt,
    expiresAt: c.expiresAt,
  };
}

function renderValue(c: FactCandidate): string {
  if (c.field === "hours") return `${c.value.days.join(" ")} ${c.value.opens} to ${c.value.closes}`;
  return String(c.value);
}

/**
 * The path of a stored source URL. The schema has already proved it is an
 * absolute http(s) URL, so the parse cannot fail on a file that reached here;
 * if it somehow does, the answer is a placeholder, never the raw string.
 */
export function pathOnly(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).pathname || "/";
  } catch {
    return "(unreadable)";
  }
}

/**
 * `discoveredVia` is being added to the crawl log's page record this sprint
 * (pipeline-engineer). Read it when present, tolerate its absence, and never
 * depend on its exact type: a string renders as itself, anything else as
 * compact JSON.
 */
function pageView(page: CrawlPage): PageView {
  return {
    path: page.path,
    outcome: page.outcome,
    status: page.status ?? null,
    discoveredVia: readDiscoveredVia(page),
    bytes: page.bytes,
    ms: page.ms,
  };
}

export function readDiscoveredVia(page: object): string | null {
  if (!("discoveredVia" in page)) return null;
  const via: unknown = (page as { discoveredVia?: unknown }).discoveredVia;
  if (via === undefined || via === null) return null;
  if (typeof via === "string") return via;
  const text = JSON.stringify(via);
  return text.length > 80 ? `${text.slice(0, 79)}...` : text;
}

function refusalCounts(refusals: CandidatesFile["log"]["refusals"]): RefusalCount[] {
  const by = new Map<RefusalReason, { count: number; fields: Set<FactField> }>();
  for (const r of refusals) {
    const entry = by.get(r.reason) ?? { count: 0, fields: new Set<FactField>() };
    entry.count += 1;
    entry.fields.add(r.field);
    by.set(r.reason, entry);
  }
  return [...by.entries()]
    .map(([reason, { count, fields }]) => ({
      reason,
      count,
      fields: FACT_FIELDS.filter((f) => fields.has(f)),
    }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}
