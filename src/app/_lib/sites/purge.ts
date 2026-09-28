import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { Db } from "@/lib/providers/db/types";
import { defaultFilesPurgeRoots, runFilesPurge, type FilesPurgeRoots } from "./purge-files";
import {
  PURGE_LIMIT_DEFAULT,
  PURGE_LIMIT_MAX,
  type PurgeOptions,
  type PurgeOutcome,
  type PurgeReport,
  type PurgeRow,
} from "./purge-guard";

export {
  PURGE_LIMIT_DEFAULT,
  PURGE_LIMIT_MAX,
  PURGE_RETENTION_DAYS,
  purgeBlockers,
  type PurgeEvidence,
  type PurgeOptions,
  type PurgeOutcome,
  type PurgeReport,
  type PurgeRow,
  type SubscriptionEvidence,
} from "./purge-guard";

/**
 * The INV-10 purge of unclaimed previews, and the guard that keeps it off
 * every tenant that asked for anything. ADR-0014 condition 2, sprint
 * 2026-09-28-jj.
 *
 * INV-10: a speculative preview is "deleted at 90 days if unclaimed".
 * ADR-0014 condition 2: purge safety is a guard, not a convention; the purge
 * may never touch a claimed, subscribed, paused or paying tenant.
 *
 * ## Where the guard lives
 * In the database, first. 0019's `tenants_purge_guard` trigger refuses any
 * delete of a tenant for which `tenant_purge_blockers` names a reason, for
 * every role, whoever wrote the delete; `subscriptions_purge_guard` refuses
 * the side door (emptying the subscription first) and both demotions (back to
 * `preview`, back to `none`). The purge itself is the SQL function
 * `purge_unclaimed_previews(p_execute, p_limit)`, which audits each deletion
 * to `tenant_purges` in the same subtransaction. The code here never deletes
 * a tenant row; in postgres mode it only calls that function.
 *
 * `purgeBlockers` (`./purge-guard.ts`) is the TypeScript mirror of the subset of those
 * reasons the files backend can see, so files mode (dev and tests) refuses
 * exactly what the database refuses for the same evidence. The scratch suite
 * proves the two agree state by state (purge.pg.test.ts).
 *
 * ## Safe by default
 * Every entry point is a dry run unless the caller passes `execute: true`,
 * spelled out. The cron route never passes it. A dry run writes nothing: no
 * audit row, no file, no lock held past the read.
 *
 * ## Postgres mode: owed by the integrations-engineer
 * No provider SDK is imported outside `src/lib/providers/` (ADR-0005), so the
 * RPC to `purge_unclaimed_previews` is a `Db` method this module cannot write.
 * The contract it needs is `PreviewPurgeTable` below, as `Db.previewPurge`.
 * Until the provider carries it, postgres mode refuses with
 * `PreviewPurgeUnavailableError`, which is the safe side.
 */

// ------------------------------------------------ the postgres contract (owed)

/**
 * OWED by the integrations-engineer, as `Db.previewPurge` in
 * `src/lib/providers/db/`: one RPC to 0019's
 * `purge_unclaimed_previews(p_execute boolean, p_limit int)`, rows mapped
 * camelCase, `reasons` as returned. The fake mirrors `purgeBlockers` and the
 * predicate. It adds no other delete to the interface: the deletion is the
 * database's, behind its own trigger.
 */
export interface PreviewPurgeTable {
  run(args: { readonly execute: boolean; readonly limit: number }): Promise<readonly PreviewPurgeDbRow[]>;
}

export interface PreviewPurgeDbRow {
  readonly tenantId: string;
  readonly slug: string;
  readonly purgeAfter: string;
  readonly outcome: PurgeOutcome;
  readonly reasons: readonly string[];
}

export class PreviewPurgeUnavailableError extends Error {
  constructor() {
    super(
      "The postgres purge needs Db.previewPurge (an RPC to 0019's purge_unclaimed_previews), which the db provider " +
        "does not carry yet. Nothing was read or deleted.",
    );
    this.name = "PreviewPurgeUnavailableError";
  }
}

function previewPurgeTable(db: Db): PreviewPurgeTable {
  // Structural probe, not a cast to trust: the provider gains the member
  // when the integrations-engineer lands it, and until then this refuses.
  const table = (db as Db & { readonly previewPurge?: PreviewPurgeTable }).previewPurge;
  if (!table || typeof table.run !== "function") throw new PreviewPurgeUnavailableError();
  return table;
}

// ------------------------------------------------------------------ the run

export class PurgeOptionsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PurgeOptionsError";
  }
}

export function normalizePurgeOptions(options: PurgeOptions = {}): { execute: boolean; limit: number } {
  const limit = options.limit ?? PURGE_LIMIT_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > PURGE_LIMIT_MAX) {
    throw new PurgeOptionsError(`limit must be an integer from 1 to ${PURGE_LIMIT_MAX}`);
  }
  return { execute: options.execute === true, limit };
}

export function reportOf(execute: boolean, rows: readonly PurgeRow[]): PurgeReport {
  const counts: Record<PurgeOutcome, number> = { would_purge: 0, purged: 0, skipped: 0, failed: 0 };
  for (const row of rows) counts[row.outcome] += 1;
  return { mode: execute ? "execute" : "dry_run", rows, counts };
}

export interface PurgeDeps {
  readonly backend?: "files" | "postgres";
  readonly db?: () => Db;
  readonly filesRoots?: FilesPurgeRoots;
  readonly now?: () => Date;
}

/**
 * Runs the INV-10 purge on the selected backend. A dry run unless
 * `options.execute === true`.
 */
export async function runPreviewPurge(options: PurgeOptions = {}, deps: PurgeDeps = {}): Promise<PurgeReport> {
  const { execute, limit } = normalizePurgeOptions(options);
  const backend = deps.backend ?? selectDataBackend();
  if (backend === "files") {
    const rows = await runFilesPurge({
      execute,
      limit,
      roots: deps.filesRoots ?? defaultFilesPurgeRoots(),
      now: (deps.now ?? (() => new Date()))(),
    });
    return reportOf(execute, rows);
  }
  const table = previewPurgeTable((deps.db ?? storeDb)());
  const dbRows = await table.run({ execute, limit });
  return reportOf(
    execute,
    dbRows.map((row) => ({ slug: row.slug, purgeAfter: row.purgeAfter, outcome: row.outcome, reasons: [...row.reasons] })),
  );
}
