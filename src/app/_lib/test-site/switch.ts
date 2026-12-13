import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { socialPostingLive } from "@/app/_lib/social/flag";

/**
 * Issue #675: turn Google (Business Profile) or social posting on for the test
 * site alone, so it can be checked before anyone else gets it.
 *
 * A site is on only when it is listed twice: in `TEST_SITE_SLUGS` here, which
 * no environment variable can widen, and in the feature's environment list
 * (comma-separated slugs). Both lists' variables are unset everywhere, so
 * this is off for every site. The global flags work as before.
 */
export const TEST_SITE_SLUGS: readonly string[] = Object.freeze(["brendan-test-roofing"]);

export const GBP_TEST_SITES = "GBP_TEST_SITES";
export const SOCIAL_TEST_SITES = "SOCIAL_TEST_SITES";

type Env = Readonly<Record<string, string | undefined>>;

function listed(value: string | undefined): readonly string[] {
  const named = (value ?? "").split(",").map((s) => s.trim());
  return TEST_SITE_SLUGS.filter((slug) => named.includes(slug));
}

/** Is Google on for this tenant? */
export function gbpOn(slug: string, env: Env = process.env): boolean {
  return GBP_ENABLED || listed(env[GBP_TEST_SITES]).includes(slug);
}

/** Is Google on for anyone? Sweeps ask this first, then `gbpOn` per tenant. */
export function gbpAnyOn(env: Env = process.env): boolean {
  return GBP_ENABLED || listed(env[GBP_TEST_SITES]).length > 0;
}

/** Is social posting on for this tenant? */
export function socialOn(slug: string, env: Env = process.env): boolean {
  return socialPostingLive(env) || listed(env[SOCIAL_TEST_SITES]).includes(slug);
}

/** Is social posting on for anyone? */
export function socialAnyOn(env: Env = process.env): boolean {
  return socialPostingLive(env) || listed(env[SOCIAL_TEST_SITES]).length > 0;
}
