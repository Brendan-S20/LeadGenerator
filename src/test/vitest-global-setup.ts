import { assertTestEnvIsSafe } from "@/lib/env/prod-guard";

/**
 * Vitest global setup: the production guard for test runs. #96, #223.
 *
 * Runs once, in the main vitest process, before any worker starts and before
 * any test file is collected. When the environment names a production or
 * hosted database, through any backend and any database URL variable, it
 * throws, and vitest exits non-zero with zero tests run. Tests that need a
 * hosted-looking URL for a fake (`https://proj.supabase.co` against a stubbed
 * fetch) set it inside the test, after this has passed.
 *
 * Not skippable by design. CLAUDE.md: a DATA_BACKEND=postgres run uses the
 * scratch-Postgres stack only, never Supabase.
 */
export default function setup(): void {
  assertTestEnvIsSafe(process.env);
}
