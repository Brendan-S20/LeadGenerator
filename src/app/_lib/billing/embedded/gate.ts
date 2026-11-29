import { supabaseUrlIsProduction, testEnvProductionHazards } from "@/lib/env/prod-guard";

/**
 * The one gate for embedded billing (ADR-0067). Default off. Every action
 * calls it, and calls it again for the signed-in slug, so a flag flipped by
 * mistake still opens nothing outside the test sandbox.
 *
 * All of these must hold, and any doubt refuses (fail closed):
 *   1. EMBEDDED_BILLING_ENABLED is exactly "true".
 *   2. The deployment is shown not to be production (`deployRefusal`), in any
 *      letter case. A Vercel preview (VERCEL=1), or a local dev or test process
 *      (NODE_ENV development or test). Anything else, a production build off
 *      Vercel and an unknown value included, refuses.
 *   3. The signed-in slug is in EMBEDDED_BILLING_SLUGS (a code constant, not
 *      an environment variable, so turning it wider is a reviewed change).
 *   4. STRIPE_SECRET_KEY is a test-mode secret key (sk_test_).
 *   5. STRIPE_PUBLISHABLE_KEY is a test-mode publishable key (pk_test_).
 *   6. The database is not production: no variable names the live project
 *      ref or a hosted Supabase or pooler host (`testEnvProductionHazards`),
 *      and with DATA_BACKEND=postgres, SUPABASE_URL is present and not
 *      production (`supabaseUrlIsProduction`: unparseable counts as production).
 *
 * Reads names and tests values; nothing returns or logs a value.
 */

export const EMBEDDED_BILLING_ENABLED_ENV = "EMBEDDED_BILLING_ENABLED";
export const STRIPE_PUBLISHABLE_KEY_ENV = "STRIPE_PUBLISHABLE_KEY";

/** The only tenants embedded billing may touch. Widening this is a code change with a review. */
export const EMBEDDED_BILLING_SLUGS: readonly string[] = Object.freeze(["brendan-test-roofing"]);

export type EmbeddedGateRefusal = "flag_off" | "production_deploy" | "deploy_not_known" | "slug_not_allowed" | "secret_key_not_test" | "publishable_key_not_test" | "database_not_safe";

export type EmbeddedGate = { readonly open: true; readonly publishableKey: string } | { readonly open: false; readonly why: EmbeddedGateRefusal };

type Env = Readonly<Record<string, string | undefined>>;

export function embeddedGate(slug: string | null | undefined, env: Env = process.env): EmbeddedGate {
  if (env[EMBEDDED_BILLING_ENABLED_ENV] !== "true") return { open: false, why: "flag_off" };
  const deploy = deployRefusal(env);
  if (deploy) return { open: false, why: deploy };
  if (typeof slug !== "string" || !EMBEDDED_BILLING_SLUGS.includes(slug)) return { open: false, why: "slug_not_allowed" };
  if (!/^sk_test_[A-Za-z0-9]+$/.test((env.STRIPE_SECRET_KEY ?? "").trim())) return { open: false, why: "secret_key_not_test" };
  const publishable = (env[STRIPE_PUBLISHABLE_KEY_ENV] ?? "").trim();
  if (!/^pk_test_[A-Za-z0-9]+$/.test(publishable)) return { open: false, why: "publishable_key_not_test" };
  if (!databaseIsSafe(env)) return { open: false, why: "database_not_safe" };
  return { open: true, publishableKey: publishable };
}

/** Null only where the environment says it is not production. Nothing set is not an answer. */
function deployRefusal(env: Env): "production_deploy" | "deploy_not_known" | null {
  const read = (name: string) => env[name]?.trim().toLowerCase() ?? "";
  const vercelEnv = read("VERCEL_ENV");
  if (vercelEnv === "production" || read("VERCEL_TARGET_ENV") === "production") return "production_deploy";
  if (vercelEnv === "preview") return read("VERCEL") === "1" ? null : "deploy_not_known";
  if (vercelEnv !== "" && vercelEnv !== "development") return "deploy_not_known";
  const nodeEnv = read("NODE_ENV");
  if (nodeEnv === "production") return "production_deploy";
  return nodeEnv === "development" || nodeEnv === "test" ? null : "deploy_not_known";
}

function databaseIsSafe(env: Env): boolean {
  try {
    if (testEnvProductionHazards(env, { postgresRequiresUrl: true }).length > 0) return false;
    if (env.DATA_BACKEND?.trim() === "postgres" && supabaseUrlIsProduction(env.SUPABASE_URL)) return false;
    return true;
  } catch {
    return false;
  }
}
