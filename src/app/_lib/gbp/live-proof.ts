import type { ProofFeed } from "@/lib/schemas/site";
import type { TierId } from "@/lib/providers/billing";
import { SITE_REVIEWS_CLASS } from "./consent";
import { liveProofFeed } from "./feed";
import { siteReviewsRefused } from "./health";
import type { GbpStore } from "./store";
import { appGbpStore } from "./wiring";
import { gbpOn } from "@/app/_lib/test-site/switch";

/**
 * Issue #64, slice 64-C: the live proof feed for one tenant, read at serve
 * time from the connection and the review cache. Nothing is stored on the
 * prospect record, so a review sync needs no rebuild and `proofSha256` on the
 * stored inputs is untouched.
 *
 * With `GBP_ENABLED` false this returns before it touches a store. Any failure
 * reads as no feed: the site renders as it does without one.
 */
export async function liveProofFor(
  slug: string,
  tier: TierId | undefined,
  deps: { enabled?: boolean; store?: GbpStore | null; now?: Date; packOf?: (slug: string) => Promise<string | null> } = {},
): Promise<ProofFeed | undefined> {
  const on = deps.enabled ?? gbpOn(slug);
  if (!on) return undefined;
  if (tier === undefined || tier === "foundation") return undefined;
  try {
    const store = deps.store === undefined ? appGbpStore() : deps.store;
    if (!store) return undefined;
    // An owner who turned website reviews off sees them stop at once, cache or not.
    if (!(await store.activeGrant(slug, SITE_REVIEWS_CLASS))) return undefined;
    // A grant recorded before the health rule, or a pack set after it, still shows nothing.
    if (await siteReviewsRefused(slug, deps.packOf)) return undefined;
    const connection = (await store.connections(slug)).find((c) => !c.revokedAt) ?? null;
    if (!connection) return undefined;
    // The cache can also hold reviews read only to draft replies (#69): nothing shows without `site_reviews`.
    if (!(await store.activeGrant(slug, "site_reviews"))) return undefined;
    const reviews = await store.reviews(connection.id);
    return liveProofFeed({ tier, connection, reviews, enabled: on, ...(deps.now ? { now: deps.now } : {}) });
  } catch {
    return undefined;
  }
}
