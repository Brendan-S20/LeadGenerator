import { approveDriftItem, dismissDriftItem, type DriftDecideDeps, type DriftDecision } from "./drift-decide";

const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OwnerDriftOutcome = DriftDecision | { status: "unavailable" };

/**
 * The server action's logic, kept out of the "use server" file so tests can
 * reach it. The decision word and the item id are untrusted form input: any
 * other word, or an id that is not a uuid, is `unavailable` before a dep is
 * built. `deps` is a builder, so nothing is constructed for a bad request.
 */
export async function decideDriftForOwner(slug: string, itemId: string, decision: string, deps: () => DriftDecideDeps | null): Promise<OwnerDriftOutcome> {
  if (!ITEM_ID.test(itemId) || (decision !== "approve" && decision !== "dismiss")) return { status: "unavailable" };
  const built = deps();
  if (!built) return { status: "unavailable" };
  return decision === "approve" ? approveDriftItem({ tenantSlug: slug, itemId }, built) : dismissDriftItem({ tenantSlug: slug, itemId }, built);
}
