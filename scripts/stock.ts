/**
 * The stock library's operator CLI. ADR-0020 decision 3, INV-29.
 *
 *   npm run stock -- fetch <pack> <subject-id> [--count N] [--page N]
 *   npm run stock -- approve <id>... --operator "First Last" --attest
 *   npm run stock -- reject <id>... --operator "First Last"
 *   npm run stock -- withdraw <id>... --operator "First Last"
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for every verb (the
 * library is database only), and PEXELS_API_KEY for fetch. The logic and its
 * tests live in src/app/_lib/media/stock-cli.ts; this file only binds it to
 * the process.
 *
 * JOIN POINTS, both integrations-engineer work (ADR-0020 "Owners"), landed
 * in sprint 2026-09-25-q wave 2b: the db provider's stockPhotos and
 * stockMedia tables, and the stock-photos storage store with the ADR-0019
 * re-encode behind it. Fetch builds the store before any search is spent, so
 * a missing SUPABASE_URL or key stops it before the search; a bucket not yet
 * created fails every put, and since bytes go first and the row last, no
 * library row is written.
 */
import { sharedPostgresDb } from "../src/lib/providers/db";
import { liveStockProvider, STOCK_PROVIDER_ENV } from "../src/lib/providers/stock";
import { runStockCli } from "../src/app/_lib/media/stock-cli";
import { stockTablesFrom } from "../src/app/_lib/media/stock-tables";
import { supabaseStockBytesStore } from "../src/lib/providers/storage";
import { tenantsUsingStockPhotoForOps } from "../src/app/_lib/ops/stock";

runStockCli(
  process.argv.slice(2),
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  {
    env: process.env,
    tables: () => stockTablesFrom(sharedPostgresDb()),
    bytes: () => supabaseStockBytesStore(),
    // Pexels only (INV-29): the selector is fixed here, never read from the environment.
    provider: () => liveStockProvider({ env: { ...process.env, [STOCK_PROVIDER_ENV]: "pexels" } }),
    tenantsUsing: tenantsUsingStockPhotoForOps,
  },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`failed    ${err instanceof Error ? err.name : "UnknownError"}\n`);
    process.exit(3);
  },
);
