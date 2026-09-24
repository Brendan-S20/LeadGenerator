/**
 * Copy the file-backed suppression list into outbound_suppressions. INV-25,
 * ADR-0017 decision 4: this runs, and the queen verifies its counts, BEFORE
 * DATA_BACKEND flips to postgres, because a read from an un-backfilled table
 * un-suppresses every address that opted out.
 *
 *   npx tsx --env-file=.env.local scripts/backfill-suppression.ts            copy by id, then verify
 *   npx tsx --env-file=.env.local scripts/backfill-suppression.ts --verify   verify only, writes nothing
 *
 * Reads every event file under data/suppression/ (or NORTHLIGHT_SUPPRESSION_DIR),
 * inserts each by its id with ignore-duplicates (never merge: an UPDATE that
 * 0006's trigger refuses), prints counts only, never an address, and exits
 * nonzero on any failed insert or any file whose id is not a row. Safe to
 * re-run: a second run inserts nothing. Needs SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY. The logic and its tests live in
 * src/app/_lib/suppression/backfill-cli.ts; this file only binds it to the
 * process. See docs/11-running-locally.md, "The store swap".
 */
import { relative } from "node:path";
import { sharedPostgresDb } from "../src/lib/providers/db";
import { runBackfillCli } from "../src/app/_lib/suppression/backfill-cli";
import { defaultSuppressionRoot } from "../src/app/_lib/suppression/store";

const root = defaultSuppressionRoot();
const rel = relative(process.cwd(), root.suppressionRoot);

runBackfillCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  { db: sharedPostgresDb, root, displayRoot: rel && !rel.startsWith("..") ? rel : root.suppressionRoot },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
