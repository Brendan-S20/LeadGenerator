import { randomUUID } from "node:crypto";
import type { ProfileField } from "@/lib/providers/gbp";
import type { ActionClass, GbpLocationRef, GbpReview } from "@/lib/providers/types";
import type { GbpGrantClass } from "./consent";

/**
 * Storage for the Business Profile connection (issue #64), shaped on draft
 * migration 0046: one `gbp_connections` row per location (issue #71), the
 * `reviews` cache keyed by connection, `consent_grants` and `action_log`.
 *
 * Only the in-memory implementation exists. The postgres adapter lands with
 * 0046 once Brendan approves and applies it, and the compliance officer
 * re-reviews it before it merges (condition 10 on PR #147). Until then nothing
 * selects a backend for this store, and `GBP_ENABLED` is false.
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
  /** When the snapshot below was fetched. Set only when the snapshot is written; the purge keys on it (0046 M2). */
  readonly snapshotFetchedAt: Date | null;
  /** Business Profile Content (`metadata.newReviewUri`, `metadata.mapsUri`), purged at 30 days. */
  readonly newReviewUri: string | null;
  readonly mapsUri: string | null;
  /** Google's aggregate as returned, never rounded on the way in. Content, purged with the links. */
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

const NO_SNAPSHOT = { snapshotFetchedAt: null, newReviewUri: null, mapsUri: null, averageRating: null, totalReviewCount: null } as const;

export interface ConsentGrant {
  readonly id: string;
  readonly tenantSlug: string;
  readonly class: GbpGrantClass;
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

/** The one action a profile sync logs. Its payload is `{ changes: [{ field, after }] }`: our values only, never Google's (INV-6). */
export const PROFILE_SYNC_ACTION = "gbp.update";

export interface CachedReview extends GbpReview {
  readonly connectionId: string;
  readonly fetchedAt: Date;
}

export interface GbpStore {
  saveConnection(row: Omit<GbpConnection, "id" | "revokedAt" | "lastSyncedAt" | "snapshotFetchedAt" | keyof GbpSyncSnapshot>): Promise<GbpConnection>;
  connections(tenantSlug: string): Promise<GbpConnection[]>;
  /** The live connection for a Google location, whichever tenant holds it. 0046: at most one. */
  liveConnectionForLocation(locationId: string): Promise<GbpConnection | null>;
  markSynced(connectionId: string, at: Date, snapshot: GbpSyncSnapshot): Promise<void>;
  /** Revokes the connection, and at once deletes its cached reviews and nulls its snapshot (compliance finding 10). */
  revokeConnection(connectionId: string, at: Date): Promise<void>;
  grant(row: Omit<ConsentGrant, "id" | "revokedAt">): Promise<ConsentGrant>;
  activeGrant(tenantSlug: string, cls: GbpGrantClass): Promise<ConsentGrant | null>;
  revokeGrants(tenantSlug: string, classes: readonly GbpGrantClass[], at: Date): Promise<void>;
  logAction(row: Omit<ActionLogRow, "id" | "notifiedAt">): Promise<ActionLogRow>;
  actions(tenantSlug: string): Promise<ActionLogRow[]>;
  /** Replaces the cached reviews for one live connection. A revoked connection is left empty. */
  replaceReviews(connectionId: string, rows: readonly CachedReview[]): Promise<void>;
  reviews(connectionId: string): Promise<CachedReview[]>;
  /** INV-6: deletes every cached review fetched before `cutoff`, and nulls every snapshot fetched before it. Returns the count of reviews removed. */
  purgeBefore(cutoff: Date): Promise<number>;
}

/**
 * What we last wrote to each field of one location, read back from our own
 * `action_log` rows. These are our confirmed values, so they may be kept
 * durably (compliance finding 1, item b).
 */
export async function lastWrittenValues(store: GbpStore, tenantSlug: string, locationId: string): Promise<Partial<Record<ProfileField, string>>> {
  const out: Partial<Record<ProfileField, string>> = {};
  const rows = (await store.actions(tenantSlug))
    .filter((r) => r.class === "profile_info" && r.action === PROFILE_SYNC_ACTION && r.target === `locations/${locationId}`)
    .sort((a, b) => a.performedAt.getTime() - b.performedAt.getTime());
  for (const row of rows) {
    const changes = (row.payload as { changes?: Array<{ field: ProfileField; after: string }> } | null)?.changes ?? [];
    for (const c of changes) out[c.field] = c.after;
  }
  return out;
}

export function memoryGbpStore(options: { failLogAction?: () => boolean } = {}): GbpStore {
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
      // One live row per Google location across every tenant, as 0046's
      // gbp_connections_live_location index holds: a reconnect follows a revoke.
      for (const c of connections.values()) {
        if (c.ref.locationId === row.ref.locationId && !c.revokedAt) {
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
    async liveConnectionForLocation(locationId) {
      return [...connections.values()].find((c) => c.ref.locationId === locationId && !c.revokedAt) ?? null;
    },
    async markSynced(id, at, snapshot) {
      // A revoked row takes no snapshot: nothing comes back after disconnect cleared it (compliance finding 10).
      if (connections.get(id)?.revokedAt) return;
      update(id, { lastSyncedAt: at, snapshotFetchedAt: at, ...snapshot });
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
      if (options.failLogAction?.()) throw new Error("action_log insert failed");
      const saved: ActionLogRow = { ...row, id: randomUUID(), notifiedAt: null };
      log.push(saved);
      return saved;
    },
    async actions(tenantSlug) {
      return log.filter((r) => r.tenantSlug === tenantSlug);
    },
    async replaceReviews(id, rows) {
      // Same rule as markSynced: no cache for a revoked or unknown connection.
      const row = connections.get(id);
      if (!row || row.revokedAt) return;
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
        if (c.snapshotFetchedAt && c.snapshotFetchedAt < cutoff) update(c.id, NO_SNAPSHOT);
      }
      return removed;
    },
  };
}
