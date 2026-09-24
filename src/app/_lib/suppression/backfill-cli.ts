import type { Db } from "@/lib/providers/db/types";
import { backfillSuppression, verifyBackfill } from "./backfill";
import type { SuppressionStoreRoot } from "./schema";

/**
 * `scripts/backfill-suppression.ts`, the logic. INV-25's order and ADR-0017's
 * cutover: copy every event file into `outbound_suppressions` by id
 * (ignore-duplicates), then check that every file's id is a row. Run before
 * the flip, have the queen verify the counts, flip, then run once more to
 * catch anything written between the check and the flip.
 *
 *   npx tsx --env-file=.env.local scripts/backfill-suppression.ts            copy, then verify
 *   npx tsx --env-file=.env.local scripts/backfill-suppression.ts --verify   verify only, writes nothing
 *
 * Prints counts and nothing else: no address, no address hash, no event id,
 * no file path below the root. INV-25 forbids releasing the list, and a
 * terminal scrollback is a release. Errors print their name and kind only.
 *
 * Exit codes: 0 every file is a row; 1 any file failed to copy or the id
 * check found one missing; 2 usage; 3 could not run (configuration, network).
 */

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface CliDeps {
  db: () => Db;
  root: SuppressionStoreRoot;
  /** How the root is shown: a path relative to the working directory. */
  displayRoot: string;
}

const USAGE = "usage: backfill-suppression [--verify]";

export async function runBackfillCli(argv: readonly string[], io: CliIo, deps: CliDeps): Promise<number> {
  const unknown = argv.filter((arg) => arg !== "--verify");
  if (unknown.length > 0) {
    io.err(USAGE);
    return 2;
  }
  const verifyOnly = argv.includes("--verify");

  let db: Db;
  try {
    db = deps.db();
  } catch (err) {
    io.err(`could not run    ${describe(err)}`);
    return 3;
  }

  try {
    io.out(`suppression ${verifyOnly ? "verify" : "backfill"}`);
    io.out(`  source         ${deps.displayRoot}`);

    let failed = 0;
    if (!verifyOnly) {
      const counts = await backfillSuppression(db, deps.root);
      failed = counts.failed;
      io.out(`  event files    ${counts.files}`);
      io.out(`  inserted       ${counts.inserted}`);
      io.out(`  already there  ${counts.alreadyPresent}`);
      io.out(`  failed         ${counts.failed}`);
    }

    const verdict = await verifyBackfill(db, deps.root);
    if (verifyOnly) io.out(`  event files    ${verdict.files}`);
    io.out(`  table rows     ${verdict.tableCount}`);
    io.out(`  files missing  ${verdict.missing}`);
    io.out(`  complete       ${verdict.complete && failed === 0 ? "yes" : "no"}`);

    if (failed > 0 || !verdict.complete) {
      io.err("NOT COMPLETE: do not flip DATA_BACKEND to postgres. Fix the failed or missing files and re-run.");
      return 1;
    }
    return 0;
  } catch (err) {
    io.err(`could not run    ${describe(err)}`);
    return 3;
  }
}

/** Name and kind only: never a message, which could quote a value. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return "UnknownError";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" ? `${err.name} (${kind})` : err.name;
}
