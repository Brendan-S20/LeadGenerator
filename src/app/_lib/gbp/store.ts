import { randomUUID } from "node:crypto";
import type { GbpErrorKind, ProfileField } from "@/lib/providers/gbp";
import type { ActionClass, GbpLocationRef, GbpReview } from "@/lib/providers/types";
import type { GbpGrantClass } from "./consent";

/**
 * Storage for the Business Profile connection (issue #64), shaped on draft
 * migration 0046: one `gbp_connections` row per location (issue #71), the
 * `reviews` cache keyed by connection, `consent_grants` and `action_log`; and
 * on draft migration 0051: `gbp_manager_invites`, the manager model.
 *
 * The manager model (compliance finding 4 on PR #147, Brendan's decision of
 * 2026-11-10, INV-5): a connection holds no token. Every call to Google is
 * made with CustomerReady's own manager credential, which lives in the
 * environment. A connection row exists only once the owner's invitation to
 * that account was accepted and checked. 0051 makes `refresh_token_enc` null
 * on every row, and this store refuses a row that carries one.
 *
 * Two implementations: the in-memory one here, for tests and the race
 * checks in `sync.test.ts`, and the postgres one in `store-postgres.ts` over
 * 0046, 0051 and 0062, which `wiring.ts` selects in postgres mode. Both hold
 * the same rules; the postgres one holds the cache guard inside one database
 * transaction (0062, the condition carried from PR #161). `GBP_ENABLED` is
 * false: every entry point refuses before it reaches a store.
 */

export interface GbpConnection {
  readonly id: string;
  readonly tenantSlug: string;
  /** `accountId` is CustomerReady's manager account, the account every call is made as. */
  readonly ref: GbpLocationRef;
  /** The accepted manager invitation this connection rests on. */
  readonly inviteId: string;
  /** When the invitation was accepted and checked. */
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

/** What `cacheReviews` answered. Only `cached` wrote anything. */
export type CacheReviewsOutcome = "cached" | "revoked" | "no_consent" | "not_found";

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

/** Every action that writes to an owner's profile: the profile sync, a Google post (`social/publisher.ts`) and a review reply (`lib/reviews/publish.ts`). */
export const PROFILE_WRITE_ACTIONS: readonly string[] = [PROFILE_SYNC_ACTION, "social.google.post", "replyToReview"];

export interface CachedReview extends GbpReview {
  readonly connectionId: string;
  readonly fetchedAt: Date;
}

/**
 * Where an owner's invitation to CustomerReady's manager account stands.
 *   invited   the owner told us they sent it; we have not seen it at Google.
 *   pending   Google lists it for our account and it is matched to this tenant.
 *   accepted  we accepted it as Manager and checked the location and its owner.
 *   declined  we refused it (owner role offered, no owner left, unreachable,
 *             or taken): the owner sends a new one.
 *   removed   the owner disconnected and Google confirmed we are off the
 *             profile, or the invitation was withdrawn before acceptance.
 */
export const MANAGER_INVITE_STATES = ["invited", "pending", "accepted", "declined", "removed"] as const;
export type ManagerInviteState = (typeof MANAGER_INVITE_STATES)[number];

export const MANAGER_DECLINE_REASONS = [
  "not_manager_role",
  "no_owner",
  "location_not_accessible",
  "account_not_accessible",
  "account_mismatch",
  "location_taken",
] as const;
export type ManagerDeclineReason = (typeof MANAGER_DECLINE_REASONS)[number];

/** A step that failed at Google and is retried; /ops shows each. */
export const MANAGER_FAILURES = ["accept_failed", "location_unresolved", "decline_failed", "remove_failed"] as const;
export type ManagerFailure = (typeof MANAGER_FAILURES)[number];

export interface ManagerInvite {
  readonly id: string;
  readonly tenantSlug: string;
  /** Which location this invitation is for: `business_locations.position`, 1 to 5 (issue #474, migration 0073). */
  readonly locationPosition: number;
  readonly state: ManagerInviteState;
  /** `owner:{accountId}` of the signed-in owner who said they sent it. */
  readonly invitedBy: string;
  readonly invitedAt: Date;
  /** Google's resource name, `accounts/{ours}/invitations/{id}`, once matched. An id, never Content. */
  readonly googleInvitation: string | null;
  /** Set on acceptance. */
  readonly ref: GbpLocationRef | null;
  readonly acceptedAt: Date | null;
  readonly declinedAt: Date | null;
  readonly declineReason: ManagerDeclineReason | null;
  /**
   * When CustomerReady's removal from the profile was requested: an owner
   * disconnect, a cancelled subscription, or a failed access check whose
   * removal at Google failed. Not proof the owner asked. INV-5's seven
   * business days run from here.
   */
  readonly removeRequestedAt: Date | null;
  readonly removedAt: Date | null;
  readonly lastFailure: ManagerFailure | null;
  readonly lastFailureAt: Date | null;
  readonly lastFailureKind: GbpErrorKind | null;
  readonly updatedAt: Date;
}

export type ManagerInvitePatch = Partial<Omit<ManagerInvite, "id" | "tenantSlug" | "locationPosition" | "invitedBy" | "invitedAt">>;

/** States that hold a location's one open invitation (0073: at most one per tenant and location). */
export const OPEN_INVITE_STATES: readonly ManagerInviteState[] = ["invited", "pending", "accepted"];

export interface GbpStore {
  saveInvite(row: { tenantSlug: string; invitedBy: string; invitedAt: Date; locationPosition?: number }): Promise<ManagerInvite>;
  /** One location's newest invitation, whatever its state. Location 1 when none is named. */
  latestInvite(tenantSlug: string, locationPosition?: number): Promise<ManagerInvite | null>;
  /** Every invitation of one tenant, all locations, newest first. */
  tenantInvites(tenantSlug: string): Promise<ManagerInvite[]>;
  /** Every invitation, newest first, for the poller and /ops. */
  invites(): Promise<ManagerInvite[]>;
  updateInvite(id: string, patch: ManagerInvitePatch): Promise<ManagerInvite>;
  saveConnection(row: Omit<GbpConnection, "id" | "revokedAt" | "lastSyncedAt" | "snapshotFetchedAt" | keyof GbpSyncSnapshot>): Promise<GbpConnection>;
  connections(tenantSlug: string): Promise<GbpConnection[]>;
  /** The live connection for a Google location, whichever tenant holds it. 0046: at most one. */
  liveConnectionForLocation(locationId: string): Promise<GbpConnection | null>;
  markSynced(connectionId: string, at: Date, snapshot: GbpSyncSnapshot): Promise<void>;
  /**
   * The review sync's one write: replaces the cached reviews and writes the
   * snapshot, dated `at`, only for a live connection whose tenant holds a
   * live `site_reviews` grant, checked in the same step as the write (the
   * condition on PR #161: a disconnect landing mid-fetch leaves nothing
   * cached). Nothing is written on a refusal.
   */
  cacheReviews(connectionId: string, at: Date, rows: readonly CachedReview[], snapshot: GbpSyncSnapshot | null): Promise<CacheReviewsOutcome>;
  /** Revokes the connection, and at once deletes its cached reviews and nulls its snapshot (compliance finding 10). */
  revokeConnection(connectionId: string, at: Date): Promise<void>;
  /** Nulls one connection's snapshot and leaves the connection live: `site_reviews` turned off (#69). Needs no grant. */
  clearSnapshot(connectionId: string): Promise<void>;
  grant(row: Omit<ConsentGrant, "id" | "revokedAt">): Promise<ConsentGrant>;
  activeGrant(tenantSlug: string, cls: GbpGrantClass): Promise<ConsentGrant | null>;
  revokeGrants(tenantSlug: string, classes: readonly GbpGrantClass[], at: Date): Promise<void>;
  logAction(row: Omit<ActionLogRow, "id" | "notifiedAt">): Promise<ActionLogRow>;
  actions(tenantSlug: string): Promise<ActionLogRow[]>;
  /** Sets `action_log.notified_at` on this tenant's row, once (INV-2): only while it is null, the one change the 0001 guard allows. */
  markNotified(tenantSlug: string, actionId: string, at: Date): Promise<void>;
  /** The newest `limit` profile writes (`PROFILE_WRITE_ACTIONS`) across every tenant, newest first, for /ops. */
  recentWrites(limit: number): Promise<ActionLogRow[]>;
  /** Deletes these cached reviews of one connection, and with them their reply rows. Needs no grant: deleting is always allowed (#69). */
  deleteReviews(connectionId: string, reviewIds: readonly string[]): Promise<void>;
  /** Replaces the cached reviews for one live connection. A revoked connection is left empty. */
  replaceReviews(connectionId: string, rows: readonly CachedReview[]): Promise<void>;
  reviews(connectionId: string): Promise<CachedReview[]>;
  /** INV-6: deletes every cached review fetched before `cutoff`, and nulls every snapshot fetched before it. Returns the count of reviews removed. */
  purgeBefore(cutoff: Date): Promise<number>;
}

/** The newest invitation of each location, from rows ordered newest first. */
export function latestPerLocation(newestFirst: readonly ManagerInvite[]): ManagerInvite[] {
  const seen = new Map<number, ManagerInvite>();
  for (const i of newestFirst) if (!seen.has(i.locationPosition)) seen.set(i.locationPosition, i);
  return [...seen.values()].sort((a, b) => a.locationPosition - b.locationPosition);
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
  const invites = new Map<string, ManagerInvite>();
  let inviteSeq = 0;
  const order = new Map<string, number>();

  const update = (id: string, patch: Partial<GbpConnection>) => {
    const row = connections.get(id);
    if (row) connections.set(id, { ...row, ...patch });
  };

  const mineNewestFirst = (tenantSlug: string) =>
    [...invites.values()].filter((i) => i.tenantSlug === tenantSlug).sort((a, b) => order.get(b.id)! - order.get(a.id)!);

  return {
    async saveInvite(row) {
      // 0073 gbp_manager_invites_open_location: one open invitation per tenant and location.
      const locationPosition = row.locationPosition ?? 1;
      for (const i of invites.values()) {
        if (i.tenantSlug === row.tenantSlug && i.locationPosition === locationPosition && OPEN_INVITE_STATES.includes(i.state)) {
          throw new Error("an open invitation for this location already exists");
        }
      }
      const saved: ManagerInvite = {
        ...row,
        locationPosition,
        id: randomUUID(),
        state: "invited",
        googleInvitation: null,
        ref: null,
        acceptedAt: null,
        declinedAt: null,
        declineReason: null,
        removeRequestedAt: null,
        removedAt: null,
        lastFailure: null,
        lastFailureAt: null,
        lastFailureKind: null,
        updatedAt: row.invitedAt,
      };
      invites.set(saved.id, saved);
      order.set(saved.id, inviteSeq++);
      return saved;
    },
    async latestInvite(tenantSlug, locationPosition = 1) {
      return mineNewestFirst(tenantSlug).find((i) => i.locationPosition === locationPosition) ?? null;
    },
    async tenantInvites(tenantSlug) {
      return mineNewestFirst(tenantSlug);
    },
    async invites() {
      return [...invites.values()].sort((a, b) => order.get(b.id)! - order.get(a.id)!);
    },
    async updateInvite(id, patch) {
      const row = invites.get(id);
      if (!row) throw new Error("no such invitation");
      const next: ManagerInvite = { ...row, ...patch };
      if (next.state === "accepted") {
        if (!next.ref || !next.acceptedAt) throw new Error("an accepted invitation names its location and when");
        for (const i of invites.values()) {
          if (i.id !== id && i.state === "accepted" && i.ref?.locationId === next.ref.locationId) throw new Error("this location already has an accepted manager invitation");
        }
      }
      invites.set(id, next);
      return next;
    },
    async saveConnection(row) {
      // The manager model: no connection carries a token (0051 refresh_token_enc is null).
      if ("refreshTokenEnc" in (row as object) || "refreshToken" in (row as object)) {
        throw new Error("a Business Profile connection never stores a token; CustomerReady calls Google as its own manager account");
      }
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
    async cacheReviews(id, at, rows, snapshot) {
      // The same guard the postgres function holds under its row lock, in one
      // synchronous step here: nothing is written unless every check passes.
      const row = connections.get(id);
      if (!row) return "not_found";
      if (row.revokedAt) return "revoked";
      // As 0089: the reply grant alone may cache reviews, never a snapshot. 0089
      // also drops pre-grant reviews with no reply row; here `syncReviews` does.
      if (!grants.some((g) => g.tenantSlug === row.tenantSlug && (g.class === "site_reviews" || (g.class === "reviews" && snapshot === null)) && !g.revokedAt)) return "no_consent";
      cache.set(id, [...rows]);
      if (snapshot) update(id, { lastSyncedAt: at, snapshotFetchedAt: at, ...snapshot });
      return "cached";
    },
    async revokeConnection(id, at) {
      const row = connections.get(id);
      // The first revoke time stands on a repeat, as 0062's function keeps it.
      update(id, { revokedAt: row?.revokedAt ?? at, ...NO_SNAPSHOT });
      cache.delete(id);
    },
    async clearSnapshot(id) {
      if (connections.has(id)) update(id, NO_SNAPSHOT);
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
    async markNotified(tenantSlug, actionId, at) {
      const i = log.findIndex((r) => r.id === actionId && r.tenantSlug === tenantSlug && !r.notifiedAt);
      if (i >= 0) log[i] = { ...log[i]!, notifiedAt: at };
    },
    async recentWrites(limit) {
      return log
        .filter((r) => PROFILE_WRITE_ACTIONS.includes(r.action))
        .sort((a, b) => b.performedAt.getTime() - a.performedAt.getTime())
        .slice(0, limit);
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
    async deleteReviews(connectionId, reviewIds) {
      const rows = cache.get(connectionId);
      if (rows) cache.set(connectionId, rows.filter((r) => !reviewIds.includes(r.id)));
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
