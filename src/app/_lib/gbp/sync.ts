import { pendingFieldsFrom, planProfileSync, type ProfileChange, type ProfileSyncPlan } from "@/lib/providers/gbp";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { ActionClass, GbpProvider } from "@/lib/providers/types";
import { withConsent, type ConsentStore } from "@/lib/consent";
import { SITE_REVIEWS_CLASS } from "./consent";
import { GBP_ENABLED } from "./flag";
import { PROFILE_SYNC_ACTION, lastWrittenValues, type GbpConnection, type GbpStore } from "./store";

/**
 * Profile and review sync for one connection (issue #64).
 *
 * Profile. Run when a fact is confirmed or changed, never as a nightly
 * reconciliation of the whole profile (compliance finding 1, item d). It reads
 * Google's pending updates and our last written values, plans, and writes
 * through `withConsent` on the `profile_info` grant, which logs one
 * `action_log` row for the sync with our values only (INV-1, INV-6). The row's
 * `notified_at` stays null until the owner notice goes, and the 36-hour alert
 * watches it (INV-2). If the write lands and the row does not, `withConsent`
 * throws `ConsentRecordError` for the job runner to raise as an ops alert; it
 * is never retried.
 *
 * Reviews. Read the newest page and replace the cache with it, dated now, on
 * the `site_reviews` grant. The purge removes anything older than 29 days.
 */

export interface SyncDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly gbp: GbpProvider;
  readonly now?: () => Date;
}

export type ProfileSyncResult =
  | { status: "written"; changes: readonly ProfileChange[]; actionId: string; plan: ProfileSyncPlan }
  | { status: "nothing_to_write"; plan: ProfileSyncPlan }
  | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

/** The store as `withConsent` reads it. Tenant ids here are slugs, as everywhere in the store. */
export function consentStoreOf(store: GbpStore, now: () => Date): ConsentStore & { lastId: () => string | null } {
  let lastId: string | null = null;
  return {
    lastId: () => lastId,
    async liveGrant(tenantId, cls) {
      const g = await store.activeGrant(tenantId, cls);
      return g ? { id: g.id, tenantId, class: cls, grantedAt: g.grantedAt, revokedAt: g.revokedAt } : null;
    },
    async recordAction(row) {
      const saved = await store.logAction({
        tenantSlug: row.tenantId,
        consentGrantId: row.consentGrantId,
        class: row.class,
        action: row.action,
        target: row.target ?? "",
        payload: row.payload,
        performedAt: now(),
      });
      lastId = saved.id;
      return { actionLogId: saved.id };
    },
  };
}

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
  const cls: ActionClass = "profile_info";
  if (!(await deps.store.activeGrant(connection.tenantSlug, cls))) return { status: "refused", reason: "no_consent" };

  const [location, suggested, lastWritten] = await Promise.all([
    deps.gbp.getLocation(connection.ref),
    deps.gbp.listSuggestedEdits(connection.ref),
    lastWrittenValues(deps.store, connection.tenantSlug, connection.ref.locationId),
  ]);
  const plan = planProfileSync({
    facts: args.facts,
    confirmed: args.confirmed,
    location,
    publishedSiteUrl: args.publishedSiteUrl,
    pendingOnGoogle: pendingFieldsFrom(suggested),
    lastWritten,
  });
  if (plan.changes.length === 0) return { status: "nothing_to_write", plan };

  const consent = consentStoreOf(deps.store, deps.now ?? (() => new Date()));
  await withConsent(
    consent,
    {
      tenantId: connection.tenantSlug,
      class: cls,
      action: PROFILE_SYNC_ACTION,
      target: `locations/${connection.ref.locationId}`,
      payload: () => ({ changes: plan.changes.map((c) => ({ field: c.field, after: c.after })) }),
    },
    (grant) => deps.gbp.updateInfo({ ref: connection.ref, patch: plan.patch, consentGrantId: grant.id }),
  );
  return { status: "written", changes: plan.changes, actionId: consent.lastId()!, plan };
}

export type ReviewSyncResult = { status: "synced"; count: number } | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

export async function syncReviews(connection: GbpConnection, deps: SyncDeps): Promise<ReviewSyncResult> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { status: "refused", reason: "disabled" };
  if (connection.revokedAt) return { status: "refused", reason: "revoked" };
  if (!(await deps.store.activeGrant(connection.tenantSlug, SITE_REVIEWS_CLASS))) return { status: "refused", reason: "no_consent" };
  const now = deps.now?.() ?? new Date();
  const [page, location] = await Promise.all([deps.gbp.listReviews(connection.ref), deps.gbp.getLocation(connection.ref)]);
  // A disconnect or a revoked grant can land while Google is answering. Read
  // both again before caching, so nothing comes back after disconnect deleted
  // it (compliance finding 10, INV-6).
  const live = await deps.store.liveConnectionForLocation(connection.ref.locationId);
  if (live?.id !== connection.id) return { status: "refused", reason: "revoked" };
  if (!(await deps.store.activeGrant(connection.tenantSlug, SITE_REVIEWS_CLASS))) return { status: "refused", reason: "no_consent" };
  // Then the store checks both again inside the write itself (one database
  // transaction in postgres, 0062): the condition on PR #161.
  const outcome = await deps.store.cacheReviews(
    connection.id,
    now,
    page.reviews.map((r) => ({ ...r, connectionId: connection.id, fetchedAt: now })),
    {
      newReviewUri: location.newReviewUri ?? null,
      mapsUri: location.mapsUri ?? null,
      averageRating: page.averageRating ?? null,
      totalReviewCount: page.totalReviewCount ?? null,
    },
  );
  if (outcome === "no_consent") return { status: "refused", reason: "no_consent" };
  if (outcome !== "cached") return { status: "refused", reason: "revoked" };
  return { status: "synced", count: page.reviews.length };
}

/**
 * The age at which cached Business Profile Content goes: 29 days, inside
 * Google's 30-day cap with a day's margin for a nightly job (0046 M1). The
 * live feed uses the same cutoff.
 */
export const REVIEW_CACHE_DAYS = 29;

/** INV-6: the nightly purge. */
export async function purgeExpired(store: GbpStore, now: Date = new Date()): Promise<number> {
  return store.purgeBefore(new Date(now.getTime() - REVIEW_CACHE_DAYS * 86_400_000));
}
