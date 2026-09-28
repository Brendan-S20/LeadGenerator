import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/app/_lib/billing/state";
import { defaultStoreRoot } from "@/app/_lib/billing/store";
import { listProspectSlugs } from "./files";
import { PURGE_RETENTION_DAYS, purgeBlockers, type PurgeRow, type SubscriptionEvidence } from "./purge-guard";
import { defaultRoots } from "./store";

/**
 * The files backend of the INV-10 purge (dev and tests; the files backend
 * refuses to load on Vercel, ADR-0017 decision 2). Same guard, same outcomes,
 * same dry-run default as the database's `purge_unclaimed_previews` (0019).
 *
 * What differs, because files hold less:
 *   - There is no `purge_after` column. The retention clock is the mtime of
 *     the prospect's `facts.json` plus 90 days. A re-save restarts it, where
 *     postgres keeps the insert-time value; files mode errs toward keeping.
 *   - There is no tenant status or custom domain; a prospect directory is a
 *     `preview` with neither. The subscription record decides, as it does in
 *     postgres today.
 *   - A subscription file that cannot be read is a blocker
 *     (`subscription_unreadable`), never an absent record.
 *
 * Deletion removes `<prospects>/<slug>/` and `<sites>/<slug>/` and nothing
 * else: no subscription file (a purgeable tenant's is empty or absent), no
 * suppression event, no account, no outbox message. Each is moved into a
 * staging directory first (a rename, atomic on one filesystem), the audit
 * record is written, and only then is the staging removed; a failure before
 * the audit record moves both back.
 *
 * The audit record, `<purges>/<purgedAt>-<id>.json`, written with `wx` so it
 * is never overwritten, names the slug by SHA-256 only, as `tenant_purges`
 * does.
 */

export interface FilesPurgeRoots {
  readonly prospectsRoot: string;
  readonly sitesRoot: string;
  readonly subscriptionsRoot: string;
  readonly purgesRoot: string;
}

export function defaultFilesPurgeRoots(): FilesPurgeRoots {
  const sites = defaultRoots();
  return {
    prospectsRoot: sites.prospectsRoot,
    sitesRoot: sites.sitesRoot,
    subscriptionsRoot: defaultStoreRoot().subscriptionsRoot,
    purgesRoot: process.env.NORTHLIGHT_PURGES_DIR ?? join(process.cwd(), "data/purges"),
  };
}

export interface FilesPurgeRun {
  readonly execute: boolean;
  readonly limit: number;
  readonly roots: FilesPurgeRoots;
  readonly now: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface Candidate {
  readonly slug: string;
  readonly createdAt: Date;
  readonly purgeAfter: Date;
}

export async function runFilesPurge(run: FilesPurgeRun): Promise<PurgeRow[]> {
  const candidates: Candidate[] = [];
  for (const slug of listProspectSlugs({ prospectsRoot: run.roots.prospectsRoot, sitesRoot: run.roots.sitesRoot })) {
    const facts = join(run.roots.prospectsRoot, slug, "facts.json");
    // A directory without facts.json is not a record; it is never a candidate.
    if (!existsSync(facts)) continue;
    const createdAt = statSync(facts).mtime;
    const purgeAfter = new Date(createdAt.getTime() + PURGE_RETENTION_DAYS * DAY_MS);
    if (purgeAfter.getTime() >= run.now.getTime()) continue;
    // ADR-0014's candidate predicate: no subscription other than none.
    if (subscriptionEvidence(slug, run.roots).blocks) continue;
    candidates.push({ slug, createdAt, purgeAfter });
  }
  candidates.sort((a, b) => a.purgeAfter.getTime() - b.purgeAfter.getTime() || a.slug.localeCompare(b.slug));

  const runId = randomUUID();
  const rows: PurgeRow[] = [];
  for (const candidate of candidates.slice(0, run.limit)) {
    const purgeAfter = candidate.purgeAfter.toISOString();
    const blockers = blockersFor(candidate.slug, run.roots);
    if (blockers.length > 0) {
      rows.push({ slug: candidate.slug, purgeAfter, outcome: "skipped", reasons: blockers });
      continue;
    }
    if (!run.execute) {
      rows.push({ slug: candidate.slug, purgeAfter, outcome: "would_purge", reasons: [] });
      continue;
    }
    try {
      purgeOne(candidate, run, runId);
      rows.push({ slug: candidate.slug, purgeAfter, outcome: "purged", reasons: [] });
    } catch (error) {
      rows.push({ slug: candidate.slug, purgeAfter, outcome: "failed", reasons: [`error:${errorName(error)}`] });
    }
  }
  return rows;
}

function blockersFor(slug: string, roots: FilesPurgeRoots): string[] {
  const evidence = subscriptionEvidence(slug, roots);
  if (evidence.unreadable) return ["subscription_unreadable"];
  return purgeBlockers({ tenantStatus: "preview", customDomain: null, ownerOnTenant: false, subscription: evidence.record });
}

function purgeOne(candidate: Candidate, run: FilesPurgeRun, runId: string): void {
  // Re-read the guard at the moment of deletion: a claim may have landed
  // since the candidate was listed.
  const late = blockersFor(candidate.slug, run.roots);
  if (late.length > 0) throw new PurgeRefusedError(late);

  const id = randomUUID();
  const staging = join(run.roots.purgesRoot, `.staging-${id}`);
  mkdirSync(staging, { recursive: true });
  const prospectDir = join(run.roots.prospectsRoot, candidate.slug);
  const siteDir = join(run.roots.sitesRoot, candidate.slug);
  const hadSite = existsSync(siteDir);

  renameSync(prospectDir, join(staging, "prospect"));
  try {
    if (hadSite) renameSync(siteDir, join(staging, "site"));
    const purgedAt = new Date();
    const record = {
      runId,
      slugSha256: createHash("sha256").update(candidate.slug, "utf8").digest("hex"),
      tenantCreatedAt: candidate.createdAt.toISOString(),
      purgeAfter: candidate.purgeAfter.toISOString(),
      retentionDays: PURGE_RETENTION_DAYS,
      sitesDeleted: hadSite ? 1 : 0,
      purgedAt: purgedAt.toISOString(),
    };
    const stamp = record.purgedAt.replace(/[:.]/g, "-");
    writeFileSync(join(run.roots.purgesRoot, `${stamp}-${id}.json`), JSON.stringify(record, null, 2), { encoding: "utf8", flag: "wx" });
  } catch (error) {
    // Nothing is audited, so nothing is deleted: put both back.
    if (existsSync(join(staging, "site"))) renameSync(join(staging, "site"), siteDir);
    renameSync(join(staging, "prospect"), prospectDir);
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  rmSync(staging, { recursive: true, force: true });
}

class PurgeRefusedError extends Error {
  constructor(readonly blockers: readonly string[]) {
    super(`purge refused: ${blockers.join(", ")}`);
    this.name = "PurgeRefusedError";
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

// ------------------------------------------------------ subscription evidence

interface EvidenceRead {
  readonly record: SubscriptionEvidence | null;
  readonly unreadable: boolean;
  /** True when ADR-0014's candidate predicate already excludes it (a readable state other than none). */
  readonly blocks: boolean;
}

// Listed as a candidate so the report shows it, then skipped by the guard.
const UNREADABLE: EvidenceRead = { record: null, unreadable: true, blocks: false };

/**
 * Reads `<subscriptions>/<slug>.json` directly, not through the billing
 * store: the store answers by `DATA_BACKEND`, and this module is the files
 * backend whatever the process selected. Anything unexpected is unreadable,
 * and unreadable blocks.
 */
function subscriptionEvidence(slug: string, roots: FilesPurgeRoots): EvidenceRead {
  const file = join(roots.subscriptionsRoot, `${slug}.json`);
  if (!existsSync(file)) return { record: null, unreadable: false, blocks: false };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return UNREADABLE;
  }
  if (typeof raw !== "object" || raw === null) return UNREADABLE;
  const r = raw as Record<string, unknown>;
  const state = r.state;
  if (typeof state !== "string" || !(SUBSCRIPTION_STATES as readonly string[]).includes(state)) {
    return UNREADABLE;
  }
  const str = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
  const len = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
  const record: SubscriptionEvidence = {
    state: state as SubscriptionState,
    accountId: str(r.accountId),
    ownerEmail: str(r.ownerEmail),
    claimedAt: str(r.claimedAt),
    receipts: len(r.receipts),
    processedEventKeys: len(r.processedEventKeys),
    activeSessionId: str(r.activeSessionId),
    startedAt: str(r.startedAt),
    publishedAt: str(r.publishedAt),
  };
  return { record, unreadable: false, blocks: record.state !== "none" };
}
