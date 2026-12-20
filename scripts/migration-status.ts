/**
 * Which supabase/migrations files a database shows as applied. Read only.
 *
 *   MIGRATION_STATUS_DB_URL=postgresql://... npx tsx scripts/migration-status.ts
 *
 * The files are applied by hand and nothing records it, so this looks for the
 * public tables and functions each file creates (src/lib/migrations/status.ts)
 * and prints, per file name, applied, partial, missing or no_objects, with a
 * found/total count. It never prints the connection string, a host, a row or
 * an object name.
 *
 * Read only twice over: the one statement is a SELECT, and the session is
 * opened with default_transaction_read_only on, so a write would be refused
 * by the server. The URL is split into psql's own PG* variables for the
 * child process, so it is not on a command line. Run it against scratch
 * Postgres. A host that is not local (localhost, loopback, or a bare docker
 * service name) is refused unless MIGRATION_STATUS_ALLOW_HOSTED=1; the refusal
 * never names the host.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { listMigrationFiles, readMigration } from "../src/lib/migrations/static";
import { checkHost, parsePresent, psqlEnv, READ_QUERY } from "../src/lib/migrations/read";
import { formatStatus, statusOf, type PresentObjects } from "../src/lib/migrations/status";

async function readPresent(url: string): Promise<PresentObjects> {
  const env = psqlEnv(url);
  const out = await new Promise<string>((resolve, reject) => {
    execFile("psql", ["-X", "-A", "-t", "-F", "|", "-v", "ON_ERROR_STOP=1", "-c", READ_QUERY], { env, timeout: 30_000, maxBuffer: 4_000_000 }, (err, stdout) => {
      // The error text can carry the host; say only that the read failed.
      if (err) reject(new Error(`psql did not complete (${typeof err.code === "number" ? `exit ${err.code}` : "no exit code"})`));
      else resolve(stdout);
    });
  });
  return parsePresent(out);
}

async function main(): Promise<number> {
  const url = process.env["MIGRATION_STATUS_DB_URL"];
  if (!url) {
    console.error("Set MIGRATION_STATUS_DB_URL to the database to read. Nothing was read.");
    return 2;
  }
  const guard = checkHost(url);
  if (!guard.ok) {
    console.error(guard.message);
    return 3;
  }
  let present: PresentObjects;
  try {
    present = await readPresent(url);
  } catch (err) {
    console.error(err instanceof Error ? err.message : "could not read the database");
    return 1;
  }
  const files = listMigrationFiles(join(process.cwd(), "supabase/migrations"));
  console.log(formatStatus(statusOf(files.map(readMigration), present)));
  return 0;
}

main().then((code) => process.exit(code));
