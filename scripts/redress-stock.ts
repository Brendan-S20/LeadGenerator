/**
 * The INV-29 P3 re-dress re-run: `npm run stock -- redress`, as its own entry.
 *
 *   npm run stock:redress -- <library-id> --operator "First Last" [--reason <code>]
 *
 * For a stock photo already withdrawn (`npm run stock -- withdraw <id>
 * --operator "First Last" --reason <code>`, which re-dresses in the same run):
 * finishes the tenant-row flip, re-dresses each served site that still draws
 * the photo (removal only, never a replacement), retries each customer notice
 * still unsent, and writes one ops_audit row. Needs DATA_BACKEND=postgres,
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and a live named ops operator.
 * `--reason` is read only when no reason is recorded for the withdrawal.
 * The logic and its tests live in src/app/_lib/media/stock-cli.ts and
 * src/app/_lib/media/stock-takedown.ts; this file only binds it to the process.
 */
import { sharedPostgresDb } from "../src/lib/providers/db";
import { liveStockProvider, STOCK_PROVIDER_ENV } from "../src/lib/providers/stock";
import { runStockCli } from "../src/app/_lib/media/stock-cli";
import { stockTablesFrom } from "../src/app/_lib/media/stock-tables";
import { supabaseStockBytesStore } from "../src/lib/providers/storage";
import { tenantsUsingStockPhotoForOps } from "../src/app/_lib/ops/stock";

runStockCli(
  ["redress", ...process.argv.slice(2)],
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  {
    env: process.env,
    tables: () => stockTablesFrom(sharedPostgresDb()),
    bytes: () => supabaseStockBytesStore(),
    // Never called by redress; bound as scripts/stock.ts binds it. Pexels only (INV-29).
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
