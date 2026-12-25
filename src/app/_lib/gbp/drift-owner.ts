import { approveDriftItem, dismissDriftItem, type DriftDecideDeps, type DriftDecision } from "./drift-decide";
import { stillChecking } from "./unconfirmed";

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
  if (decision === "dismiss") return dismissDriftItem({ tenantSlug: slug, itemId }, built);
  try {
    return await approveDriftItem({ tenantSlug: slug, itemId }, built);
  } catch (error) {
    // A lost answer: the question is back with its own message, so it is not "try again later".
    const item = await built.items.openItem(itemId, slug).catch(() => null);
    if (item && (await stillChecking(built, slug, item.locationId))) return { status: "refused", reason: "unsettled_write" };
    throw error;
  }
}
