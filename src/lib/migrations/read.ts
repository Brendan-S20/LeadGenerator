import type { PresentObjects } from "./status";

/** The one statement the status script runs: public table and function names, nothing else. */
export const READ_QUERY = `select 't' as kind, table_name as name from information_schema.tables where table_schema = 'public'
union all
select 'f' as kind, p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`;

export function psqlEnv(url: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const u = new URL(url);
  const env: NodeJS.ProcessEnv = { ...base, PGOPTIONS: "-c default_transaction_read_only=on" };
  env["PGHOST"] = decodeURIComponent(u.hostname);
  if (u.port) env["PGPORT"] = u.port;
  if (u.username) env["PGUSER"] = decodeURIComponent(u.username);
  if (u.password) env["PGPASSWORD"] = decodeURIComponent(u.password);
  env["PGDATABASE"] = decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres";
  const ssl = u.searchParams.get("sslmode");
  if (ssl) env["PGSSLMODE"] = ssl;
  return env;
}

export function parsePresent(out: string): PresentObjects {
  const tables = new Set<string>();
  const functions = new Set<string>();
  for (const line of out.split("\n")) {
    const [kind, name] = line.trim().split("|");
    if (!name) continue;
    (kind === "t" ? tables : kind === "f" ? functions : new Set<string>()).add(name);
  }
  return { tables, functions };
}
