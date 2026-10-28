/**
 * The INV-10 purge of unclaimed previews (ADR-0014 condition 2), from the
 * operator's machine. A dry run unless --execute is passed.
 *
 *   npx tsx --env-file=.env.local scripts/purge-previews.ts [--limit N]             dry run
 *   npx tsx --env-file=.env.local scripts/purge-previews.ts --execute [--limit N]   deletes
 *
 * Runs on whichever backend DATA_BACKEND selects. In postgres mode it calls
 * 0019's purge_unclaimed_previews through Db.previewPurge, and refuses (exit
 * 3, nothing read or deleted) until the db provider carries that method. The
 * database guard refuses any claimed, subscribed, paused or paying tenant
 * whatever this script asks. --execute against the production database is
 * refused (exit 4, #96): the allowlisted path there is purge-fixtures.ts.
 * Prints outcomes, slugs and blocker labels only.
 * Logic and tests: src/app/_lib/sites/purge-cli.ts.
 */
import { runPurgeCli } from "../src/app/_lib/sites/purge-cli";
import { runPreviewPurge } from "../src/app/_lib/sites/purge";
import { targetsProductionDb } from "../src/app/_lib/sites/prod-guard";

runPurgeCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  { run: (options) => runPreviewPurge(options), production: () => targetsProductionDb() },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
