import { planProfileSync, type ProfileChange, type ProfileSyncPlan } from "@/lib/providers/gbp";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { GbpProvider } from "@/lib/providers/types";
import { GBP_ENABLED } from "./flag";
import type { GbpConnection, GbpStore } from "./store";

/**
 * Profile and review sync for one connection (issue #64).
 *
 * Profile: plan the diff from the confirmed record, write it in one call that
 * names the `profile_info` grant, then log one `action_log` row per changed
 * field on that grant. The row's `notified_at` stays null until the owner
 * notice goes, and the 36-hour unnotified alert (INV-2, B3) watches it.
 *
 * Reviews: read the newest page, replace the cache with it, dated now. The
 * 30-day purge (INV-6) removes anything older.
 */

export interface SyncDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly gbp: GbpProvider;
  readonly now?: () => Date;
}

export type ProfileSyncResult =
  | { status: "written"; changes: readonly ProfileChange[]; actionIds: string[]; plan: ProfileSyncPlan }
  | { status: "nothing_to_write"; plan: ProfileSyncPlan }
  | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

export async function syncProfile(
  args: {
    connection: GbpConnection;
    facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
    confirmed: ReadonlySet<string>;
    publishedSiteUrl?: string;
  },
  deps: SyncDeps,
): Promise<ProfileSyncResult> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { status: "refused", reason: "disabled" };
  const { connection } = args;
  if (connection.revokedAt) return { status: "refused", reason: "revoked" };
  const grant = await deps.store.activeGrant(connection.tenantSlug, "profile_info");
  if (!grant) return { status: "refused", reason: "no_consent" };

  const location = await deps.gbp.getLocation(connection.ref);
  const plan = planProfileSync({ facts: args.facts, confirmed: args.confirmed, location, publishedSiteUrl: args.publishedSiteUrl });
  if (plan.changes.length === 0) return { status: "nothing_to_write", plan };

  await deps.gbp.updateInfo({ ref: connection.ref, patch: plan.patch, consentGrantId: grant.id });
  const performedAt = deps.now?.() ?? new Date();
  const actionIds: string[] = [];
  for (const change of plan.changes) {
    const row = await deps.store.logAction({
      tenantSlug: connection.tenantSlug,
      consentGrantId: grant.id,
      class: "profile_info",
      action: `gbp.update.${change.field}`,
      target: `locations/${connection.ref.locationId}`,
      payload: { field: change.field, before: change.before, after: change.after },
      performedAt,
    });
    actionIds.push(row.id);
  }
  return { status: "written", changes: plan.changes, actionIds, plan };
}

export type ReviewSyncResult = { status: "synced"; count: number } | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

export async function syncReviews(connection: GbpConnection, deps: SyncDeps): Promise<ReviewSyncResult> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { status: "refused", reason: "disabled" };
  if (connection.revokedAt) return { status: "refused", reason: "revoked" };
  if (!(await deps.store.activeGrant(connection.tenantSlug, "reviews"))) return { status: "refused", reason: "no_consent" };
  const now = deps.now?.() ?? new Date();
  const [page, location] = await Promise.all([deps.gbp.listReviews(connection.ref), deps.gbp.getLocation(connection.ref)]);
  await deps.store.replaceReviews(
    connection.id,
    page.reviews.map((r) => ({ ...r, connectionId: connection.id, fetchedAt: now })),
  );
  await deps.store.markSynced(connection.id, now, {
    newReviewUri: location.newReviewUri ?? null,
    mapsUri: location.mapsUri ?? null,
    averageRating: page.averageRating ?? null,
    totalReviewCount: page.totalReviewCount ?? null,
  });
  return { status: "synced", count: page.reviews.length };
}

export const REVIEW_CACHE_DAYS = 30;

/** INV-6: the nightly purge. Anything fetched more than 30 days ago goes. */
export async function purgeExpired(store: GbpStore, now: Date = new Date()): Promise<number> {
  return store.purgeBefore(new Date(now.getTime() - REVIEW_CACHE_DAYS * 86_400_000));
}
