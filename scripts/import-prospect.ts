/**
 * Import named prospect records from data/prospects/ into the tenants table.
 * The prospect writer for DATA_BACKEND=postgres (ADR-0017): after the flip,
 * nothing reads data/prospects/, so a record prepared there becomes a preview
 * tenant only through this.
 *
 *   npx tsx --env-file=.env.local scripts/import-prospect.ts <slug> [<slug> ...] [--no-proof] [--verified-source "<name>"]
 *
 * A record whose practiceArea is released (accounting, bookkeeping,
 * consulting) is imported only with --verified-source naming the website or
 * public registry checked (docs/03 ruling kk27; the rule and the source names
 * are in docs/11 and in the usage text).
 *
 * A record without proof.json is refused with a warning (any reviews section
 * would fail the QA gate under INV-22 and the preview would serve 503);
 * --no-proof proceeds anyway, eyes open.
 *
 * Validates exactly as the store does (facts schema, no gbp_live proof), owns
 * the new row by The North's organization looked up by name, never writes
 * lead_id. Prints slugs and outcomes only. Needs SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY. Logic and tests: src/app/_lib/sites/import-cli.ts.
 */
import { sharedPostgresDb } from "../src/lib/providers/db";
import { runImportCli } from "../src/app/_lib/sites/import-cli";
import { defaultRoots } from "../src/app/_lib/sites/store";

runImportCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  { db: sharedPostgresDb, roots: defaultRoots() },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
