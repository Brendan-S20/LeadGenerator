import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { postgresDb, silentDbLogger, type Db } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { assertTestEnvIsSafe, LIVE_PROJECT_REF } from "@/lib/env/prod-guard";

/**
 * The scratch-Postgres stack for `*.pg.test.ts` (ADR-0017, test posture). Not
 * a test file.
 *
 * What it builds, per suite: a fresh database on a local Postgres 16 cluster
 * the operator started, with Supabase's roles and `auth` schema stubbed and
 * every migration in `supabase/migrations/` (0001 to 0013 today) applied in
 * order with ON_ERROR_STOP; PostgREST in front of it, reached through a tiny
 * proxy that serves it under `/rest/v1` the way Supabase does; and a service-role JWT minted for that PostgREST
 * alone. The `Db` it hands back is the integrations-engineer's real
 * `postgresDb`, supabase-js over HTTP, so these suites exercise the stores,
 * the adapter, the wire path and the schema's CHECKs, triggers and foreign
 * keys together. Nothing here can reach the live project: a URL that names
 * it, or any Supabase host, is refused outright.
 *
 * Configuration, both required, see docs/11-running-locally.md:
 *   NORTHLIGHT_SCRATCH_PG_URL  libpq URL of the scratch cluster's maintenance
 *                              database, as a superuser (it creates databases).
 *   NORTHLIGHT_POSTGREST_BIN   path to a PostgREST 12 binary.
 * With either missing the suites skip, loudly: a banner on stderr naming what
 * is missing. `NORTHLIGHT_REQUIRE_SCRATCH_PG=1` turns that skip into a failure,
 * for a run that must prove the database (the queen's, or CI's).
 */

const run = promisify(execFile);

const MIGRATIONS_DIR = join(process.cwd(), "supabase/migrations");

export interface ScratchConfig {
  adminUrl: string;
  postgrestBin: string;
}

export type ScratchAvailability = { ok: true; config: ScratchConfig } | { ok: false; reason: string };

export function scratchAvailability(env: NodeJS.ProcessEnv = process.env): ScratchAvailability {
  const adminUrl = env.NORTHLIGHT_SCRATCH_PG_URL?.trim() ?? "";
  const postgrestBin = env.NORTHLIGHT_POSTGREST_BIN?.trim() ?? "";
  if (adminUrl && /supabase\.(co|com|net)|pooler/i.test(adminUrl)) {
    throw new Error("NORTHLIGHT_SCRATCH_PG_URL names a Supabase host. Scratch tests never run against a hosted project.");
  }
  if (adminUrl.includes(LIVE_PROJECT_REF)) {
    throw new Error("NORTHLIGHT_SCRATCH_PG_URL names the live project ref. Refusing: only the queen runs anything live.");
  }
  // #96, #223: the whole env, not only the admin URL, the same check the
  // vitest global setup runs. Holds under any config, global setup or not.
  // These suites set DATA_BACKEND=postgres themselves and pass the stack's own
  // loopback URL to the client, so only an unset SUPABASE_URL is let through.
  assertTestEnvIsSafe(env, { postgresRequiresUrl: false });
  if (!adminUrl) return { ok: false, reason: "NORTHLIGHT_SCRATCH_PG_URL is not set" };
  if (!postgrestBin) return { ok: false, reason: "NORTHLIGHT_POSTGREST_BIN is not set" };
  if (!existsSync(postgrestBin)) return { ok: false, reason: `NORTHLIGHT_POSTGREST_BIN does not exist` };
  return { ok: true, config: { adminUrl, postgrestBin } };
}

/**
 * Call at the top of a `*.pg.test.ts`. Returns the config, or null after
 * printing a banner nobody can miss; throws instead when the run requires the
 * database. Never a silent green.
 */
export function requireScratchOrAnnounceSkip(suite: string): ScratchConfig | null {
  const availability = scratchAvailability();
  if (availability.ok) return availability.config;
  const line = "=".repeat(78);
  const message =
    `\n${line}\nSKIPPED: ${suite} (scratch Postgres unavailable: ${availability.reason}).\n` +
    "These are the only tests that prove the schema's CHECKs, triggers and foreign keys and the\n" +
    "supabase-js wire path. See docs/11-running-locally.md, \"The store swap\", to run them.\n" +
    `${line}\n`;
  if (process.env.NORTHLIGHT_REQUIRE_SCRATCH_PG === "1") throw new Error(message);
  process.stderr.write(message);
  return null;
}

/**
 * The Supabase pieces a plain Postgres lacks, as 0001 to 0013 assume them.
 *
 * Roles and role membership are cluster-wide, and test files run in parallel
 * workers against one cluster. "If not exists, then create" is not atomic: two
 * workers both pass the check and one fails with a unique violation on
 * pg_authid_rolname_index (CI, #865). The advisory lock serializes the role
 * block across sessions, and each create also tolerates the role having
 * appeared meanwhile (unique_violation or duplicate_object). Everything after
 * the block is per database.
 */
const SUPABASE_STUB = `
do $$
declare r record;
begin
  perform pg_advisory_xact_lock(hashtext('northlight scratch roles'));
  for r in select * from (values
    ('anon', 'nologin noinherit'),
    ('authenticated', 'nologin noinherit'),
    ('service_role', 'nologin noinherit bypassrls'),
    ('authenticator', 'login noinherit')) v(name, opts)
  loop
    if not exists (select 1 from pg_roles where rolname = r.name) then
      begin
        execute format('create role %I %s', r.name, r.opts);
      exception when duplicate_object or unique_violation then
        null; -- another worker created it between the check and the create
      end;
    end if;
  end loop;
  grant anon, authenticated, service_role to authenticator;
end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
-- The scraper's table 0004 references; id only, never touched.
create table public.leads (id uuid primary key);
`;

export interface ScratchStack {
  /** The real adapter, over PostgREST, as the service role. */
  db: Db;
  /** The service-role env `db` is built from, so a suite can build a non-`Db`
   * provider adapter (e.g. the postgres `OpsAccounts`) against the same
   * cluster, the same wire path, the same service role. */
  restEnv: { SUPABASE_URL: string; SUPABASE_SERVICE_ROLE_KEY: string };
  /** Runs SQL as the superuser; returns the rows of the last statement as JSON. */
  sql: <T = Record<string, unknown>>(query: string) => Promise<T[]>;
  /** Runs SQL as a given role (e.g. service_role), to prove a grant or a trigger. */
  sqlAs: (role: string, query: string) => Promise<void>;
  /** Empties every public table, keeping 0001's organization row and the stubbed leads. */
  reset: () => Promise<void>;
  stop: () => Promise<void>;
  database: string;
}

function withDatabase(adminUrl: string, database: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

function withUser(url: string, user: string): string {
  const parsed = new URL(url);
  parsed.username = user;
  parsed.password = "";
  return parsed.toString();
}

async function psql(url: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "psql",
      ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", url],
      { maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => (error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout)),
    );
    child.stdin?.end(input);
  });
}

function mintServiceRoleJwt(secret: string): string {
  const enc = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = enc({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const payload = enc({ role: "service_role", iss: "northlight-scratch", iat: now, exp: now + 3600 });
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Serves PostgREST under /rest/v1, the path supabase-js calls. */
async function startRestProxy(targetPort: number): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").replace(/^\/rest\/v1/, "") || "/";
    const upstream = httpRequest(
      { host: "127.0.0.1", port: targetPort, method: req.method, path, headers: { ...req.headers, host: `127.0.0.1:${targetPort}` } },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

async function waitForPostgrest(port: number, child: ChildProcess, log: () => string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error(`PostgREST exited (${child.exitCode}):\n${log()}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`PostgREST did not come up:\n${log()}`);
}

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name))
    .sort();
}

export async function startScratchStack(config: ScratchConfig): Promise<ScratchStack> {
  const database = `nl_scratch_${randomBytes(6).toString("hex")}`;
  await psql(config.adminUrl, `create database ${database};`);
  const dbUrl = withDatabase(config.adminUrl, database);

  // Stub, then every migration in order, ON_ERROR_STOP (psql's -v above).
  await psql(dbUrl, SUPABASE_STUB);
  for (const name of migrationFiles()) {
    await psql(dbUrl, readFileSync(join(MIGRATIONS_DIR, name), "utf8"));
  }

  const jwtSecret = randomBytes(32).toString("hex");
  const restPort = await freePort();
  let output = "";
  // Only what PostgREST needs: nothing from this process's environment (no
  // key, no URL) reaches the child.
  const childEnv = {
    PATH: process.env.PATH ?? "",
    PGRST_DB_URI: withUser(dbUrl, "authenticator"),
    PGRST_DB_SCHEMAS: "public",
    PGRST_DB_ANON_ROLE: "anon",
    PGRST_JWT_SECRET: jwtSecret,
    PGRST_SERVER_HOST: "127.0.0.1",
    PGRST_SERVER_PORT: String(restPort),
    PGRST_DB_POOL: "4",
    PGRST_LOG_LEVEL: "error",
  } as unknown as NodeJS.ProcessEnv;
  const child = spawn(config.postgrestBin, [], { env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  await waitForPostgrest(restPort, child, () => output);
  const proxy = await startRestProxy(restPort);

  const restEnv = { SUPABASE_URL: `http://127.0.0.1:${proxy.port}`, SUPABASE_SERVICE_ROLE_KEY: mintServiceRoleJwt(jwtSecret) };
  const db = postgresDb({ env: restEnv, logger: silentDbLogger, maxAttempts: 1 });

  const sql = async <T>(query: string): Promise<T[]> => {
    const out = await psql(dbUrl, `select coalesce(json_agg(t), '[]'::json) from (${query.trim().replace(/;$/, "")}) t;`);
    return JSON.parse(out.trim() || "[]") as T[];
  };

  return {
    db,
    restEnv,
    database,
    sql,
    sqlAs: async (role, query) => {
      await psql(dbUrl, `set role ${role};\n${query}`);
    },
    reset: async () => {
      // Test-only, superuser, triggers bypassed on purpose: 0006 refuses
      // DELETE and TRUNCATE on the suppression list for every role, as it
      // should, and replica mode also disables the foreign-key triggers, so
      // the order tables are emptied in does not matter.
      //
      // Every public table is emptied except organizations (0001's seed row)
      // and the stubbed leads, read from the catalog rather than listed here:
      // a hand list went stale once already (it missed 0009's sign-in gate
      // counter, ops_signin_failures, so a suite could start with another
      // suite's failures on the clock). A table a later migration adds is
      // covered on arrival. Rows are deleted, never truncated: 0009 revokes
      // TRUNCATE on the gate counter, and a delete reads the same everywhere.
      await psql(
        dbUrl,
        `set session_replication_role = replica;
         do $reset$
         declare t text;
         begin
           for t in select tablename from pg_tables
                    where schemaname = 'public' and tablename not in ('organizations', 'leads')
           loop
             execute format('delete from public.%I', t);
           end loop;
         end
         $reset$;
         set session_replication_role = origin;`,
      );
    },
    stop: async () => {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => proxy.server.close(() => resolve()));
      await new Promise((resolve) => setTimeout(resolve, 100));
      await run("psql", ["-X", "-q", config.adminUrl, "-c", `drop database if exists ${database} with (force);`]);
    },
  };
}

/**
 * Registers the stack for one `describe.skipIf(!config)` block: started once
 * for the block, emptied and installed as the stores' `Db` before each test,
 * stopped and uninstalled after. Returns a getter, because the stack exists
 * only once `beforeAll` has run.
 */
export function useScratchStack(config: ScratchConfig | null): () => ScratchStack {
  let stack: ScratchStack | null = null;
  beforeAll(async () => {
    if (config) stack = await startScratchStack(config);
  }, 60_000);
  afterAll(async () => {
    setStoreDbForTests(null);
    await stack?.stop();
  });
  beforeEach(async () => {
    if (!stack) return;
    await stack.reset();
    setStoreDbForTests(stack.db);
  });
  return () => {
    if (!stack) throw new Error("scratch stack not started");
    return stack;
  };
}
