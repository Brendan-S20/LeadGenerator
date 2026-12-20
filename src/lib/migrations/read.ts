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

export type HostCheck = { ok: true } | { ok: false; message: string };

/**
 * Only a local database by default: localhost, a loopback address, or a bare
 * docker service name (one label, no dot, not an IP). Anything else needs
 * MIGRATION_STATUS_ALLOW_HOSTED=1. The message never carries the host or URL.
 */
export function checkHost(url: string, env: NodeJS.ProcessEnv = process.env): HostCheck {
  if (env["MIGRATION_STATUS_ALLOW_HOSTED"] === "1") return { ok: true };
  let host: string;
  try {
    host = decodeURIComponent(new URL(url).hostname).toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return { ok: false, message: "Refused: MIGRATION_STATUS_DB_URL is not a valid database URL. Nothing was read." };
  }
  const local =
    host === "" ||
    host === "localhost" ||
    host === "::1" ||
    /^127(\.\d{1,3}){3}$/.test(host) ||
    (/^[a-z][a-z0-9_-]*$/.test(host) && !/^\d+$/.test(host));
  if (local) return { ok: true };
  return {
    ok: false,
    message: "Refused: that database is not local (localhost, 127.0.0.1 or a docker service name). Nothing was read. To read a hosted database on purpose, set MIGRATION_STATUS_ALLOW_HOSTED=1.",
  };
}
