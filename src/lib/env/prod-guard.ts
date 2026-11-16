/**
 * The production database guard, shared core. #96, #223.
 *
 * Two callers, two policies, one notion of "hosted":
 *
 * 1. The operator purge commands (`src/app/_lib/sites/prod-guard.ts`,
 *    `targetsProductionDb`). Postgres mode only, SUPABASE_URL only. Its
 *    semantics are pinned by that module's tests and do not change here.
 *
 * 2. The vitest run (`testEnvProductionHazards`, called from
 *    `src/test/global-setup.ts` before any test file loads). Broader on
 *    purpose: every backend, every database URL variable. On Nov 14 a full
 *    `vitest run` with live Supabase env wrote unit-test fixtures into
 *    production, a repeat of #96. A test run has no business seeing a hosted
 *    database at all, so any sign of one aborts it.
 *
 * Everything here reads variable names and tests values; nothing returns,
 * logs or throws a value. Messages name variables only.
 */

export const LIVE_PROJECT_REF = "elbcbgvlkhavoebnepes";

export type EnvSource = Readonly<Record<string, string | undefined>>;

/** A supabase.co or supabase.com host, or a subdomain of one. */
export function isHostedSupabaseHost(hostname: string): boolean {
  return /(^|\.)supabase\.(co|com)$/.test(hostname.toLowerCase());
}

/**
 * The purge guard's URL classification, unchanged from #96: the live ref
 * anywhere, an unparseable or missing URL, or a hosted Supabase host all count
 * as production. A typo never reads as safe.
 */
export function supabaseUrlIsProduction(raw: string | undefined): boolean {
  const value = raw?.trim() ?? "";
  if (value.includes(LIVE_PROJECT_REF)) return true;
  let host: string;
  try {
    host = new URL(value).hostname;
  } catch {
    return true;
  }
  return isHostedSupabaseHost(host);
}

/**
 * Database URL variables the test guard always inspects. Any other variable
 * whose name looks like a database URL or host (`DB_NAME_PATTERN`) is
 * inspected too, so a new spelling is covered without editing this list.
 */
export const DB_URL_VARIABLES: readonly string[] = [
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_DB_URL",
  "DATABASE_URL",
  "DIRECT_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "POSTGRES_HOST",
  "PGHOST",
  "NORTHLIGHT_SCRATCH_PG_URL",
];

const DB_NAME_PATTERN = /SUPABASE|POSTGRES|DATABASE|(^|_)PG|(^|_)DB(_|$)/i;

/** Hosted Supabase in any spelling a URL, DSN or bare host can take. */
const HOSTED_VALUE_PATTERN = /supabase\.(co|com|net)|pooler/i;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isLoopbackUrl(raw: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(raw).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Why this environment must not run the test suite, as one line per hazard,
 * naming variables only. Empty means safe.
 *
 * - Any variable whose value contains the live project ref, whatever its name.
 * - Any database URL variable (the list above, or a database-looking name)
 *   whose value names a hosted Supabase or pooler host, whatever DATA_BACKEND
 *   says. Files mode does not make a live URL safe: a test can flip the
 *   backend, and a store can read the URL directly.
 * - DATA_BACKEND=postgres with SUPABASE_URL missing, unparseable, or not on
 *   loopback. A postgres-mode test run talks to the scratch stack's local
 *   PostgREST (127.0.0.1 or localhost) and nothing else.
 *
 * A local scratch stack passes: a loopback SUPABASE_URL, and a
 * NORTHLIGHT_SCRATCH_PG_URL on 127.0.0.1, localhost or a local socket.
 */
export function testEnvProductionHazards(env: EnvSource = process.env): string[] {
  const hazards: string[] = [];
  const names = Object.keys(env).sort();

  for (const name of names) {
    const value = env[name];
    if (typeof value !== "string" || value === "") continue;
    if (value.includes(LIVE_PROJECT_REF)) {
      hazards.push(`${name} names the live project ref`);
      continue;
    }
    const isDbVariable = DB_URL_VARIABLES.includes(name) || DB_NAME_PATTERN.test(name);
    if (isDbVariable && HOSTED_VALUE_PATTERN.test(value)) {
      hazards.push(`${name} names a hosted Supabase or pooler host`);
    }
  }

  if (env.DATA_BACKEND?.trim() === "postgres") {
    const url = env.SUPABASE_URL?.trim() ?? "";
    if (url === "") hazards.push("DATA_BACKEND is postgres and SUPABASE_URL is missing");
    else if (!isLoopbackUrl(url)) {
      const already = hazards.some((h) => h.startsWith("SUPABASE_URL "));
      if (!already) hazards.push("DATA_BACKEND is postgres and SUPABASE_URL is unparseable or not a loopback scratch PostgREST");
    }
  }

  return hazards;
}

export class ProductionTestEnvError extends Error {
  constructor(hazards: readonly string[]) {
    super(
      "Refusing to run tests: this environment targets a production or hosted database (#96, #223).\n" +
        hazards.map((h) => `  - ${h}`).join("\n") +
        "\nUnit tests run on the files backend with no Supabase env, or on the scratch-Postgres stack " +
        "(docs/11-running-locally.md). Unset the variables named above and run again. Values are never printed.",
    );
    this.name = "ProductionTestEnvError";
  }
}

/** Throws `ProductionTestEnvError` when `testEnvProductionHazards` finds anything. */
export function assertTestEnvIsSafe(env: EnvSource = process.env): void {
  const hazards = testEnvProductionHazards(env);
  if (hazards.length > 0) throw new ProductionTestEnvError(hazards);
}
