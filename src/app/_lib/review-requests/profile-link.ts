import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { REVIEW_CACHE_DAYS } from "@/app/_lib/gbp/sync";
import { appGbpStore } from "@/app/_lib/gbp/wiring";
import { REVIEW_REQUESTS_ENABLED } from "./flag";

/**
 * Issue #65: the connected Google profile's own review link, for
 * `reviewLinkFor`. One resolver for both callers, the cron's tenant context
 * (`./run.ts`) and the owner's view (`./store.ts`), so the owner sees the
 * link the email carries.
 *
 * The rules, each a way to return null (the caller then uses the Place ID):
 *  - no read at all while REVIEW_REQUESTS_ENABLED or GBP_ENABLED is false, and
 *    none when there is no store (files mode);
 *  - the primary location only (`business_locations.position` 1). A tenant
 *    with several locations has no single right link, and the Place ID on
 *    record is the primary location's too. A connection maps to a location
 *    through its invitation (`inviteId`, `locationPosition`);
 *  - a connection that is not revoked, with a snapshot fetched inside the
 *    store's own retention (`REVIEW_CACHE_DAYS`, INV-6). A link older than
 *    that is not used, even if the purge has not run yet. Nothing is stored
 *    here: the value is read and handed on, never written;
 *  - any read error is null.
 */

export interface ProfileLinkDeps {
  readonly reviewRequestsEnabled?: boolean;
  readonly gbpEnabled?: boolean;
  readonly store?: () => GbpStore | null;
  readonly now?: () => Date;
}

const PRIMARY_POSITION = 1;

export async function profileReviewUriFor(slug: string, deps: ProfileLinkDeps = {}): Promise<string | null> {
  if (!(deps.reviewRequestsEnabled ?? REVIEW_REQUESTS_ENABLED)) return null;
  if (!(deps.gbpEnabled ?? GBP_ENABLED)) return null;
  try {
    const store = (deps.store ?? appGbpStore)();
    if (!store) return null;
    const primaryInvites = new Set((await store.tenantInvites(slug)).filter((i) => i.locationPosition === PRIMARY_POSITION).map((i) => i.id));
    if (primaryInvites.size === 0) return null;
    const cutoff = (deps.now ?? (() => new Date()))().getTime() - REVIEW_CACHE_DAYS * 86_400_000;
    const fresh = (await store.connections(slug))
      .filter((c) => c.tenantSlug === slug && primaryInvites.has(c.inviteId) && c.revokedAt === null && c.newReviewUri && c.snapshotFetchedAt && c.snapshotFetchedAt.getTime() >= cutoff)
      .sort((a, b) => (b.snapshotFetchedAt?.getTime() ?? 0) - (a.snapshotFetchedAt?.getTime() ?? 0));
    return fresh[0]?.newReviewUri ?? null;
  } catch {
    return null;
  }
}
