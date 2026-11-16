import { listProspects } from "./prospects";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Slug to business name, for the Media pages (issue #171), which name a
 * business where they used to print its slug. The same prospect read Home
 * and the Work queue name rows from. A failed read is an empty map: each
 * caller falls back to the slug, never to a blank.
 */
export async function collectDashboardNames(roots: OpsRoots = defaultOpsRoots()): Promise<ReadonlyMap<string, string>> {
  try {
    const prospects = await listProspects(roots);
    return new Map(prospects.filter((p) => p.businessName).map((p) => [p.slug, p.businessName as string]));
  } catch {
    return new Map();
  }
}
