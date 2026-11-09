import { randomUUID } from "node:crypto";
import type { ActionClass, GbpLocationRef, GbpReview } from "@/lib/providers/types";

/**
 * Storage for the Business Profile connection (issue #64), shaped on draft
 * migration 0046: one `gbp_connections` row per location (issue #71), the
 * `reviews` cache keyed by location, `consent_grants` and `action_log`.
 *
 * Only the in-memory implementation exists. The postgres adapter lands with
 * 0046 once Brendan approves and applies it; until then nothing selects a
 * backend for this store, and `GBP_ENABLED` is false.
 */

export interface GbpConnection {
  readonly id: string;
  readonly tenantSlug: string;
  readonly ref: GbpLocationRef;
  readonly refreshTokenEnc: Buffer;
  readonly scope: string;
  readonly grantedAt: Date;
  readonly revokedAt: Date | null;
  readonly lastSyncedAt: Date | null;
  /** Business Profile Content (`metadata.newReviewUri`, `metadata.mapsUri`), dated by `lastSyncedAt` and purged with it at 30 days. */
  readonly newReviewUri: string | null;
  readonly mapsUri: string | null;
  /** Google's aggregate at the last sync. Content, purged with the links. */
  readonly averageRating: number | null;
  readonly totalReviewCount: number | null;
}

/** What a review sync records on the connection. Every field is Business Profile Content. */
export interface GbpSyncSnapshot {
  readonly newReviewUri: string | null;
  readonly mapsUri: string | null;
  readonly averageRating: number | null;
  readonly totalReviewCount: number | null;
}

const NO_SNAPSHOT: GbpSyncSnapshot = { newReviewUri: null, mapsUri: null, averageRating: null, totalReviewCount: null };

export interface ConsentGrant {
  readonly id: string;
  readonly tenantSlug: string;
  readonly class: ActionClass;
  readonly grantedBy: string;
  readonly grantedAt: Date;
  readonly method: "portal_toggle";
  readonly evidence: string;
  readonly revokedAt: Date | null;
}

export interface ActionLogRow {
  readonly id: string;
  readonly tenantSlug: string;
  readonly consentGrantId: string;
  readonly class: ActionClass;
  readonly action: string;
  readonly target: string;
  readonly payload: unknown;
  readonly performedAt: Date;
  readonly notifiedAt: Date | null;
}

export interface CachedReview extends GbpReview {
  readonly connectionId: string;
  readonly fetchedAt: Date;
}

export interface GbpStore {
  saveConnection(row: Omit<GbpConnection, "id" | "revokedAt" | "lastSyncedAt" | keyof GbpSyncSnapshot>): Promise<GbpConnection>;
  connections(tenantSlug: string): Promise<GbpConnection[]>;
  markSynced(connectionId: string, at: Date, snapshot: GbpSyncSnapshot): Promise<void>;
  revokeConnection(connectionId: string, at: Date): Promise<void>;
  grant(row: Omit<ConsentGrant, "id" | "revokedAt">): Promise<ConsentGrant>;
  activeGrant(tenantSlug: string, cls: ActionClass): Promise<ConsentGrant | null>;
  revokeGrants(tenantSlug: string, classes: readonly ActionClass[], at: Date): Promise<void>;
  logAction(row: Omit<ActionLogRow, "id" | "notifiedAt">): Promise<ActionLogRow>;
  actions(tenantSlug: string): Promise<ActionLogRow[]>;
  /** Replaces the cached reviews for one connection. */
  replaceReviews(connectionId: string, rows: readonly CachedReview[]): Promise<void>;
  reviews(connectionId: string): Promise<CachedReview[]>;
  /** INV-6: deletes every cached review, and nulls every connection's snapshot, fetched before `cutoff`. Returns the count of reviews removed. */
  purgeBefore(cutoff: Date): Promise<number>;
}

export function memoryGbpStore(): GbpStore {
  const connections = new Map<string, GbpConnection>();
  const grants: ConsentGrant[] = [];
  const log: ActionLogRow[] = [];
  const cache = new Map<string, CachedReview[]>();

  const update = (id: string, patch: Partial<GbpConnection>) => {
    const row = connections.get(id);
    if (row) connections.set(id, { ...row, ...patch });
  };

  return {
    async saveConnection(row) {
      // One live row per location: a reconnect replaces the revoked one.
      for (const c of connections.values()) {
        if (c.tenantSlug === row.tenantSlug && c.ref.locationId === row.ref.locationId && !c.revokedAt) {
          throw new Error("an active connection for this location already exists");
        }
      }
      const saved: GbpConnection = { ...row, id: randomUUID(), revokedAt: null, lastSyncedAt: null, ...NO_SNAPSHOT };
      connections.set(saved.id, saved);
      return saved;
    },
    async connections(tenantSlug) {
      return [...connections.values()].filter((c) => c.tenantSlug === tenantSlug);
    },
    async markSynced(id, at, snapshot) {
      update(id, { lastSyncedAt: at, ...snapshot });
    },
    async revokeConnection(id, at) {
      update(id, { revokedAt: at, ...NO_SNAPSHOT });
      cache.delete(id);
    },
    async grant(row) {
      const g: ConsentGrant = { ...row, id: randomUUID(), revokedAt: null };
      grants.push(g);
      return g;
    },
    async activeGrant(tenantSlug, cls) {
      return [...grants].reverse().find((g) => g.tenantSlug === tenantSlug && g.class === cls && !g.revokedAt) ?? null;
    },
    async revokeGrants(tenantSlug, classes, at) {
      grants.forEach((g, i) => {
        if (g.tenantSlug === tenantSlug && classes.includes(g.class) && !g.revokedAt) grants[i] = { ...g, revokedAt: at };
      });
    },
    async logAction(row) {
      if (!row.consentGrantId) throw new Error("action_log.consent_grant_id is NOT NULL");
      const saved: ActionLogRow = { ...row, id: randomUUID(), notifiedAt: null };
      log.push(saved);
      return saved;
    },
    async actions(tenantSlug) {
      return log.filter((r) => r.tenantSlug === tenantSlug);
    },
    async replaceReviews(id, rows) {
      cache.set(id, [...rows]);
    },
    async reviews(id) {
      return [...(cache.get(id) ?? [])];
    },
    async purgeBefore(cutoff) {
      let removed = 0;
      for (const [id, rows] of cache) {
        const kept = rows.filter((r) => r.fetchedAt >= cutoff);
        removed += rows.length - kept.length;
        cache.set(id, kept);
      }
      for (const c of connections.values()) {
        if (c.lastSyncedAt && c.lastSyncedAt < cutoff) update(c.id, NO_SNAPSHOT);
      }
      return removed;
    },
  };
}
