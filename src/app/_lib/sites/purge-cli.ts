import { PURGE_LIMIT_MAX, type PurgeOptions, type PurgeReport } from "./purge";
import { PROD_EXECUTE_REFUSAL } from "./prod-guard";

/**
 * The operator's purge command, the logic. INV-10, ADR-0014 condition 2.
 *
 *   npx tsx --env-file=.env.local <wrapper> [--limit N]             dry run
 *   npx tsx --env-file=.env.local <wrapper> --execute [--limit N]   deletes
 *
 * The wrapper script belongs in `scripts/` (not this sprint's path for its
 * author); it calls `runPurgeCli(process.argv.slice(2), io, { run:
 * runPreviewPurge })` and exits with the code, the `import-prospect` shape.
 *
 * Without `--execute` nothing is deleted and the first line says so. With it,
 * the first line says that too, before anything runs. Prints the outcome and
 * slug per candidate and the blocker labels for a skip, never a fact value,
 * an address or a name. Exit codes: 0 done; 1 any candidate failed; 2 usage;
 * 3 could not run; 4 refused, `--execute` against the production database
 * (#96, `./prod-guard.ts`). A dry run against production is allowed.
 */

export interface PurgeIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface PurgeCliDeps {
  run: (options: PurgeOptions) => Promise<PurgeReport>;
  /** True when the command targets the production database; the wrapper passes `targetsProductionDb`. */
  production: () => boolean;
}

const USAGE = `usage: purge-previews [--execute] [--limit N]   (N from 1 to ${PURGE_LIMIT_MAX}; dry run without --execute)`;

export async function runPurgeCli(argv: readonly string[], io: PurgeIo, deps: PurgeCliDeps): Promise<number> {
  let execute = false;
  let limit: number | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--execute") {
      execute = true;
    } else if (arg === "--limit") {
      const value = argv[i + 1];
      i += 1;
      if (value === undefined || !/^\d+$/.test(value)) {
        io.err(USAGE);
        return 2;
      }
      limit = Number(value);
      if (limit < 1 || limit > PURGE_LIMIT_MAX) {
        io.err(USAGE);
        return 2;
      }
    } else {
      io.err(USAGE);
      return 2;
    }
  }

  let production: boolean;
  try {
    production = deps.production();
  } catch (error) {
    io.err(`could not run: ${error instanceof Error ? error.name : "UnknownError"}`);
    return 3;
  }
  if (execute && production) {
    io.err(PROD_EXECUTE_REFUSAL);
    return 4;
  }

  io.out(execute ? "EXECUTE: purging unclaimed previews past 90 days" : "dry run: nothing is deleted (pass --execute to purge)");
  let report: PurgeReport;
  try {
    report = await deps.run({ execute, ...(limit === undefined ? {} : { limit }) });
  } catch (error) {
    io.err(`could not run: ${error instanceof Error ? error.name : "UnknownError"}`);
    return 3;
  }
  for (const row of report.rows) {
    const reasons = row.reasons.length > 0 ? `  ${row.reasons.join(",")}` : "";
    io.out(`${row.outcome.padEnd(11)} ${row.slug}  purge_after ${row.purgeAfter}${reasons}`);
  }
  const { would_purge, purged, skipped, failed } = report.counts;
  io.out(`${report.mode}: would_purge ${would_purge}, purged ${purged}, skipped ${skipped}, failed ${failed}`);
  return failed > 0 ? 1 : 0;
}
