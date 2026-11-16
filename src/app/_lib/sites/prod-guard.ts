import { selectDataBackend } from "@/app/_lib/data-backend";
import { LIVE_PROJECT_REF, supabaseUrlIsProduction, type EnvSource } from "@/lib/env/prod-guard";

/**
 * The production database guard for operator purge commands. #96.
 *
 * A purge command that deletes reads this before it runs. The broad INV-10
 * purge (`purge-previews --execute`) refuses outright when it targets
 * production: turning INV-10 execution on there is a separate, reviewed
 * change (0019's note), and an operator with production credentials in
 * `.env.local` should not be one flag away from it. The one deleting path
 * production allows is the allowlisted fixture purge (0038,
 * `scripts/purge-fixtures.ts`), whose slugs are fixed in the database.
 *
 * "Production" is any hosted Supabase project: postgres mode with a
 * SUPABASE_URL on a supabase.co or supabase.com host, or naming the live
 * project ref. Files mode and a local PostgREST (the scratch stack) are not.
 * Reads env names only; never prints a value.
 *
 * The URL classification lives in `src/lib/env/prod-guard.ts`, shared with
 * the vitest global setup (#223), which is stricter: it checks every backend
 * and every database URL variable. This purge policy is unchanged.
 */

export { LIVE_PROJECT_REF, type EnvSource };

export function targetsProductionDb(env: EnvSource = process.env): boolean {
  if (selectDataBackend(env) !== "postgres") return false;
  return supabaseUrlIsProduction(env.SUPABASE_URL);
}

export const PROD_EXECUTE_REFUSAL =
  "refused: this targets the production database, and purge-previews --execute never runs there (#96). " +
  "The allowlisted fixture purge is scripts/purge-fixtures.ts. Turning INV-10 execution on in production is a separate, reviewed change.";
