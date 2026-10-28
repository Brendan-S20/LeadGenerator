/**
 * The #96 allowlisted fixture purge (migration 0038), from the operator's
 * machine. A dry run unless --execute is passed.
 *
 *   npx tsx --env-file=.env.local scripts/purge-fixtures.ts [--slug S ...]             dry run
 *   npx tsx --env-file=.env.local scripts/purge-fixtures.ts --execute [--slug S ...]   deletes
 *
 * Postgres mode only: it calls 0038's purge_allowlisted_fixtures through
 * Db.fixturePurge. Only the nine slugs on the #96 allowlist can be purged;
 * vandenberg-roofing and brendan-test-roofing are refused here and by the
 * database. settle-roofing's 26 fixture attestations are the one blocker
 * exception, audited with its note. Prints slugs, outcomes and labels only.
 * Logic and tests: src/app/_lib/sites/fixture-purge-cli.ts.
 */
import { selectDataBackend, storeDb } from "../src/app/_lib/data-backend";
import { runFixturePurgeCli } from "../src/app/_lib/sites/fixture-purge-cli";
import { targetsProductionDb } from "../src/app/_lib/sites/prod-guard";

runFixturePurgeCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  {
    run: async (args) => {
      if (selectDataBackend() !== "postgres") {
        throw Object.assign(new Error("DATA_BACKEND must be postgres"), { name: "NotPostgresBackend" });
      }
      return storeDb().fixturePurge.run(args);
    },
    production: () => targetsProductionDb(),
  },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
