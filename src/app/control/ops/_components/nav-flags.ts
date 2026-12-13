import { shopEnabled } from "@/app/_lib/shop/flag";
import type { NavFlags } from "./ops-nav";
import { gbpAnyOn } from "@/app/_lib/test-site/switch";

/**
 * The flags the nav lists a sub-page behind, read from the flag modules
 * themselves (issue #169: a feature that is not available is not in
 * navigation). Nothing here flips, defaults or caches a flag; `ops-nav.ts`
 * stays pure and takes the result.
 */
export function navFlags(env: Readonly<Record<string, string | undefined>> = process.env): NavFlags {
  return { gbp: gbpAnyOn(env), shop: shopEnabled(env) };
}
