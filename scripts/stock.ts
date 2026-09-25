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
 * JOIN POINTS, both integrations-engineer work (ADR-0020 "Owners"): the db
 * provider's stockPhotos and stockMedia tables (until they land, every verb
 * exits 3 naming StockTablesNotWiredError), and the stock-photos storage
 * interface with the ADR-0019 re-encode behind it (until it lands, fetch
 * exits 3 naming StockStorageNotWiredError, before any search is spent).
 */
import { sharedPostgresDb } from "../src/lib/providers/db";
import { liveStockProvider, STOCK_PROVIDER_ENV } from "../src/lib/providers/stock";
import { runStockCli } from "../src/app/_lib/media/stock-cli";
import { StockStorageNotWiredError, stockTablesFrom } from "../src/app/_lib/media/stock-tables";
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
    bytes: () => {
      throw new StockStorageNotWiredError();
    },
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
