import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import type { GbpGrantClass } from "./consent";
import {
  MANAGER_DECLINE_REASONS,
  MANAGER_FAILURES,
  MANAGER_INVITE_STATES,
  PROFILE_WRITE_ACTIONS,
  type ActionLogRow,
  type CachedReview,
  type ConsentGrant,
  type GbpConnection,
  type GbpStore,
  type ManagerInvite,
  type ManagerInvitePatch,
} from "./store";

/**
 * The Business Profile store over the live database (issue #64): migrations
 * 0046 (`gbp_connections` per location, the `reviews` cache, the purge),
 * 0051 (`gbp_manager_invites`, no owner token) and 0062 (the two
 * transactions). Built from the shared adapter's helpers (`pgHelpersOf`), the
 * way issue #41's index approval is, so it shares the one client, the retry
 * policy, the tenant resolution and the error mapping with every other table.
 *
 * Service role only: 0046 and 0051 leave no client grant on these tables, so
 * this store is their only reader and writer, server side.
 *
 * The condition from PR #161 (the compliance officer, 2026-11-10): the review
 * cache write is one call to `gbp_cache_reviews`, which locks the connection
 * row and refuses inside that transaction if the row is revoked or the tenant
 * has no live `site_reviews` grant. `replaceReviews` and `markSynced` go
 * through the same function with the other half null, so no path caches
 * Content for a revoked connection. `revokeConnection` is one call to
 * `gbp_revoke_connection`, which revokes, nulls the snapshot and deletes the
 * cached reviews together (compliance finding 10). `purgeBefore` is 0046's
 * `purge_gbp_content`.
 *
 * Every row is parsed with zod before it is mapped (a renamed column fails
 * loudly as `malformed_response`), and every tenant-scoped read filters on the
 * tenant resolved from the caller's slug. Nothing here is behind the flag:
 * every entry point in this directory refuses before it reaches a store, and
 * a disconnect is never behind the flag (INV-5).
 */

export const GBP_MANAGER_INVITES_TABLE = "gbp_manager_invites";
export const GBP_CONNECTIONS_TABLE = "gbp_connections";
export const CONSENT_GRANTS_TABLE = "consent_grants";
export const ACTION_LOG_TABLE = "action_log";
export const REVIEWS_TABLE = "reviews";
export const GBP_CACHE_REVIEWS_RPC = "gbp_cache_reviews";
export const GBP_REVOKE_CONNECTION_RPC = "gbp_revoke_connection";
export const PURGE_GBP_CONTENT_RPC = "purge_gbp_content";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const at = (s: string) => new Date(new Date(s).toISOString());
const atOrNull = (s: string | null) => (s === null ? null : at(s));
const Slugged = z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).min(1)]);
const slugOf = (t: z.infer<typeof Slugged>) => (Array.isArray(t) ? t[0]!.slug : t.slug);

// ---------------------------------------------------------------- invites

// `*`, not a column list: `location_position` is 0073's, and disconnect and
// cancellation (INV-5) must keep reading rows if the code deploys first.
const INVITE_COLS = "*";
const INVITE_COLS_WITH_SLUG = `${INVITE_COLS}, tenants!inner(slug)`;
const RawInvite = z.object({
  id: z.string(),
  /** Absent before 0073, when every invitation is location 1's. */
  location_position: z.number().int().min(1).max(5).optional(),
  state: z.enum(MANAGER_INVITE_STATES),
  invited_by: z.string(),
  invited_at: Timestamp,
  google_invitation: z.string().nullable(),
  account_id: z.string().nullable(),
  location_id: z.string().nullable(),
  accepted_at: Timestamp.nullable(),
  declined_at: Timestamp.nullable(),
  decline_reason: z.enum(MANAGER_DECLINE_REASONS).nullable(),
  remove_requested_at: Timestamp.nullable(),
  removed_at: Timestamp.nullable(),
  last_failure: z.enum(MANAGER_FAILURES).nullable(),
  last_failure_at: Timestamp.nullable(),
  last_failure_kind: z.string().nullable(),
  updated_at: Timestamp,
});
const RawInviteWithSlug = RawInvite.extend({ tenants: Slugged });

function toInvite(raw: z.infer<typeof RawInvite>, tenantSlug: string): ManagerInvite {
  return {
    id: raw.id,
    tenantSlug,
    locationPosition: raw.location_position ?? 1,
    state: raw.state,
    invitedBy: raw.invited_by,
    invitedAt: at(raw.invited_at),
    googleInvitation: raw.google_invitation,
    ref: raw.account_id !== null && raw.location_id !== null ? { accountId: raw.account_id, locationId: raw.location_id } : null,
    acceptedAt: atOrNull(raw.accepted_at),
    declinedAt: atOrNull(raw.declined_at),
    declineReason: raw.decline_reason,
    removeRequestedAt: atOrNull(raw.remove_requested_at),
    removedAt: atOrNull(raw.removed_at),
    lastFailure: raw.last_failure,
    lastFailureAt: atOrNull(raw.last_failure_at),
    lastFailureKind: (raw.last_failure_kind as ManagerInvite["lastFailureKind"]) ?? null,
    updatedAt: at(raw.updated_at),
  };
}

/** The columns a patch may touch; `ref` becomes the two id columns. Dates are sent as ISO strings. */
function invitePatchColumns(patch: ManagerInvitePatch): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const date = (d: Date | null | undefined) => (d === undefined ? undefined : d === null ? null : d.toISOString());
  const set = (col: string, v: string | null | undefined) => {
    if (v !== undefined) out[col] = v;
  };
  set("state", patch.state);
  set("google_invitation", patch.googleInvitation);
  if (patch.ref !== undefined) {
    out.account_id = patch.ref?.accountId ?? null;
    out.location_id = patch.ref?.locationId ?? null;
  }
  set("accepted_at", date(patch.acceptedAt));
  set("declined_at", date(patch.declinedAt));
  set("decline_reason", patch.declineReason);
  set("remove_requested_at", date(patch.removeRequestedAt));
  set("removed_at", date(patch.removedAt));
  set("last_failure", patch.lastFailure);
  set("last_failure_at", date(patch.lastFailureAt));
  set("last_failure_kind", patch.lastFailureKind);
  set("updated_at", date(patch.updatedAt));
  return out;
}

// ------------------------------------------------------------ connections

const CONNECTION_COLS = "id, account_id, location_id, invite_id, granted_at, revoked_at, last_synced_at, snapshot_fetched_at, new_review_uri, maps_uri, average_rating, total_review_count";
const CONNECTION_COLS_WITH_SLUG = `${CONNECTION_COLS}, tenants!inner(slug)`;

const RawConnection = z.object({
  id: z.string(),
  account_id: z.string(),
  location_id: z.string(),
  invite_id: z.string(),
  granted_at: Timestamp,
  revoked_at: Timestamp.nullable(),
  last_synced_at: Timestamp.nullable(),
  snapshot_fetched_at: Timestamp.nullable(),
  new_review_uri: z.string().nullable(),
  maps_uri: z.string().nullable(),
  // numeric(3,2) comes back as a number from PostgREST, or as a string from an older configuration.
  average_rating: z.union([z.number(), z.string()]).nullable(),
  total_review_count: z.number().int().nullable(),
});
const RawConnectionWithSlug = RawConnection.extend({ tenants: Slugged });

function toConnection(raw: z.infer<typeof RawConnection>, tenantSlug: string): GbpConnection {
  const rating = raw.average_rating === null ? null : Number(raw.average_rating);
  return {
    id: raw.id,
    tenantSlug,
    ref: { accountId: raw.account_id, locationId: raw.location_id },
    inviteId: raw.invite_id,
    grantedAt: at(raw.granted_at),
    revokedAt: atOrNull(raw.revoked_at),
    lastSyncedAt: atOrNull(raw.last_synced_at),
    snapshotFetchedAt: atOrNull(raw.snapshot_fetched_at),
    newReviewUri: raw.new_review_uri,
    mapsUri: raw.maps_uri,
    averageRating: rating !== null && Number.isFinite(rating) ? rating : null,
    totalReviewCount: raw.total_review_count,
  };
}

// --------------------------------------------------- grants and the log

const GRANT_COLS = "id, class, granted_by, granted_at, method, evidence, revoked_at";
const RawGrant = z.object({
  id: z.string(),
  class: z.string(),
  granted_by: z.string(),
  granted_at: Timestamp,
  method: z.literal("portal_toggle"),
  evidence: z.string(),
  revoked_at: Timestamp.nullable(),
});

function toGrant(raw: z.infer<typeof RawGrant>, tenantSlug: string): ConsentGrant {
  return {
    id: raw.id,
    tenantSlug,
    class: raw.class as GbpGrantClass,
    grantedBy: raw.granted_by,
    grantedAt: at(raw.granted_at),
    method: raw.method,
    evidence: raw.evidence,
    revokedAt: atOrNull(raw.revoked_at),
  };
}

const ACTION_COLS = "id, consent_grant_id, class, action, target, payload, performed_at, notified_at";
const RawAction = z.object({
  id: z.string(),
  consent_grant_id: z.string(),
  class: z.string(),
  action: z.string(),
  target: z.string().nullable(),
  payload: z.unknown(),
  performed_at: Timestamp,
  notified_at: Timestamp.nullable(),
});

const RawActionWithSlug = RawAction.extend({ tenants: Slugged });

function toAction(raw: z.infer<typeof RawAction>, tenantSlug: string): ActionLogRow {
  return {
    id: raw.id,
    tenantSlug,
    consentGrantId: raw.consent_grant_id,
    class: raw.class as ActionLogRow["class"],
    action: raw.action,
    target: raw.target ?? "",
    payload: raw.payload ?? null,
    performedAt: at(raw.performed_at),
    notifiedAt: atOrNull(raw.notified_at),
  };
}

// ----------------------------------------------------------------- reviews

const REVIEW_COLS = "id, connection_id, author, rating, comment, created_at_google, owner_reply, fetched_at";
const RawReview = z.object({
  id: z.string(),
  connection_id: z.string(),
  author: z.string().nullable(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  comment: z.string().nullable(),
  created_at_google: Timestamp.nullable(),
  owner_reply: z.string().nullable(),
  fetched_at: Timestamp,
});

function toReview(raw: z.infer<typeof RawReview>): CachedReview {
  return {
    id: raw.id,
    connectionId: raw.connection_id,
    author: raw.author ?? "A Google user",
    rating: raw.rating,
    comment: raw.comment ?? "",
    createdAt: at(raw.created_at_google ?? raw.fetched_at),
    ...(raw.owner_reply !== null ? { ownerReply: raw.owner_reply } : {}),
    fetchedAt: at(raw.fetched_at),
  };
}

/** What `gbp_cache_reviews` takes for one review: the 0046 columns, nothing else of Google's. */
function reviewJson(r: CachedReview) {
  return {
    id: r.id,
    author: r.author,
    rating: r.rating,
    comment: r.comment,
    created_at_google: r.createdAt.toISOString(),
    owner_reply: r.ownerReply ?? null,
  };
}

const CacheOutcome = z.enum(["cached", "revoked", "no_consent", "not_found"]);

/** A row added mid-read shifts the pages under `range`, so one can come back twice. */
const uniqueById = <T extends { readonly id: string }>(rows: readonly T[]): T[] => [...new Map(rows.map((r) => [r.id, r])).values()];

/** PostgREST's answer for a function that is not there: 404 with PGRST202. */
const missingFunction = (error: unknown): boolean => error instanceof DbError && error.status === 404 && error.code === "PGRST202";

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export function postgresGbpStore(h: PgHelpers): GbpStore {
  const { client, run, exec, one, rows, tenantIdFor, pageAll } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async function cache(op: string, connectionId: string, fetchedAt: Date, reviews: readonly CachedReview[] | null, snapshot: Parameters<GbpStore["markSynced"]>[2] | null) {
    const { data } = await exec(
      op,
      client.rpc(GBP_CACHE_REVIEWS_RPC, {
        p_connection_id: connectionId,
        p_fetched_at: fetchedAt.toISOString(),
        p_reviews: reviews === null ? null : reviews.map(reviewJson),
        p_snapshot:
          snapshot === null
            ? null
            : { new_review_uri: snapshot.newReviewUri, maps_uri: snapshot.mapsUri, average_rating: snapshot.averageRating, total_review_count: snapshot.totalReviewCount },
      }),
    );
    const parsed = CacheOutcome.safeParse(data);
    if (!parsed.success) throw new DbError("malformed_response", op, {}, "The function's answer is not one 0062 returns.");
    return parsed.data;
  }

  const tenantInvites = (tenantSlug: string): Promise<ManagerInvite[]> =>
    run("gbp.tenantInvites", async () => {
      const op = "gbp.tenantInvites";
      const tenantId = await tenantIdOrNull(op, tenantSlug);
      if (tenantId === null) return [];
      const raws = await rows(
        op,
        RawInvite,
        client.from(GBP_MANAGER_INVITES_TABLE).select(INVITE_COLS).eq("tenant_id", tenantId).order("invited_at", { ascending: false }).order("id", { ascending: false }),
      );
      return raws.map((r) => toInvite(r, tenantSlug));
    });

  return {
    saveInvite: (row) =>
      run("gbp.saveInvite", async () => {
        const op = "gbp.saveInvite";
        const tenantId = await tenantIdFor(op, row.tenantSlug);
        const raw = await one(
          op,
          RawInvite,
          client
            .from(GBP_MANAGER_INVITES_TABLE)
            // Location 1 is the column's default, so its insert needs nothing from 0073.
            .insert({
              tenant_id: tenantId,
              state: "invited",
              invited_by: row.invitedBy,
              invited_at: row.invitedAt.toISOString(),
              updated_at: row.invitedAt.toISOString(),
              ...(row.locationPosition && row.locationPosition !== 1 ? { location_position: row.locationPosition } : {}),
            })
            .select(INVITE_COLS)
            .single(),
        );
        if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toInvite(raw, row.tenantSlug);
      }),

    latestInvite: async (tenantSlug, locationPosition = 1) => (await tenantInvites(tenantSlug)).find((i) => i.locationPosition === locationPosition) ?? null,

    tenantInvites,

    invites: () =>
      run("gbp.invites", async () => {
        const raws = await pageAll("gbp.invites", RawInviteWithSlug, (from, to) =>
          client.from(GBP_MANAGER_INVITES_TABLE).select(INVITE_COLS_WITH_SLUG).order("invited_at", { ascending: false }).order("id", { ascending: false }).range(from, to),
        );
        return uniqueById(raws).map((r) => toInvite(r, slugOf(r.tenants)));
      }),

    updateInvite: (id, patch) =>
      run("gbp.updateInvite", async () => {
        const op = "gbp.updateInvite";
        const columns = invitePatchColumns(patch);
        if (Object.keys(columns).length === 0) throw new DbError("invalid_request", op, {}, "An empty patch.");
        const raw = await one(op, RawInviteWithSlug, client.from(GBP_MANAGER_INVITES_TABLE).update(columns).eq("id", id).select(INVITE_COLS_WITH_SLUG).maybeSingle());
        if (!raw) throw new DbError("not_found", op, {}, "No such invitation.");
        return toInvite(raw, slugOf(raw.tenants));
      }),

    saveConnection: (row) =>
      run("gbp.saveConnection", async () => {
        const op = "gbp.saveConnection";
        // The manager model: no connection carries a token (0051 holds refresh_token_enc null).
        if ("refreshTokenEnc" in (row as object) || "refreshToken" in (row as object)) {
          throw new DbError("invalid_request", op, {}, "a Business Profile connection never stores a token; CustomerReady calls Google as its own manager account");
        }
        const tenantId = await tenantIdFor(op, row.tenantSlug);
        const raw = await one(
          op,
          RawConnection,
          client
            .from(GBP_CONNECTIONS_TABLE)
            .insert({ tenant_id: tenantId, account_id: row.ref.accountId, location_id: row.ref.locationId, invite_id: row.inviteId, granted_at: row.grantedAt.toISOString() })
            .select(CONNECTION_COLS)
            .single(),
        );
        if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toConnection(raw, row.tenantSlug);
      }),

    connections: (tenantSlug) =>
      run("gbp.connections", async () => {
        const op = "gbp.connections";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return [];
        const raws = await rows(op, RawConnection, client.from(GBP_CONNECTIONS_TABLE).select(CONNECTION_COLS).eq("tenant_id", tenantId).order("granted_at", { ascending: true }));
        return raws.map((r) => toConnection(r, tenantSlug));
      }),

    liveConnectionForLocation: (locationId) =>
      run("gbp.liveConnectionForLocation", async () => {
        const raw = await one(
          "gbp.liveConnectionForLocation",
          RawConnectionWithSlug,
          client.from(GBP_CONNECTIONS_TABLE).select(CONNECTION_COLS_WITH_SLUG).eq("location_id", locationId).is("revoked_at", null).limit(1).maybeSingle(),
        );
        return raw ? toConnection(raw, slugOf(raw.tenants)) : null;
      }),

    markSynced: (connectionId, when, snapshot) =>
      run("gbp.markSynced", async () => {
        await cache("gbp.markSynced", connectionId, when, null, snapshot);
      }),

    cacheReviews: (connectionId, when, reviews, snapshot) => run("gbp.cacheReviews", () => cache("gbp.cacheReviews", connectionId, when, reviews, snapshot)),

    revokeConnection: (connectionId, when) =>
      run("gbp.revokeConnection", async () => {
        const op = "gbp.revokeConnection";
        try {
          await exec(op, client.rpc(GBP_REVOKE_CONNECTION_RPC, { p_connection_id: connectionId, p_at: when.toISOString() }));
          return;
        } catch (error) {
          if (!missingFunction(error)) throw error;
        }
        // Before 0062 is applied (compliance finding 4 on PR #199): the same
        // two writes, in order, so a disconnect still revokes and drops the
        // cached Content rather than leaving the row live. Not one
        // transaction; 0062 is a condition of the flag.
        await exec(
          op,
          client.from(GBP_CONNECTIONS_TABLE).update({ revoked_at: when.toISOString(), snapshot_fetched_at: null, new_review_uri: null, maps_uri: null, average_rating: null, total_review_count: null }).eq("id", connectionId).is("revoked_at", null),
        );
        await exec(op, client.from(REVIEWS_TABLE).delete().eq("connection_id", connectionId));
      }),

    clearSnapshot: (connectionId) =>
      run("gbp.clearSnapshot", async () => {
        await exec("gbp.clearSnapshot", client.from(GBP_CONNECTIONS_TABLE).update({ snapshot_fetched_at: null, new_review_uri: null, maps_uri: null, average_rating: null, total_review_count: null }).eq("id", connectionId));
      }),

    grant: (row) =>
      run("gbp.grant", async () => {
        const op = "gbp.grant";
        const tenantId = await tenantIdFor(op, row.tenantSlug);
        const raw = await one(
          op,
          RawGrant,
          client
            .from(CONSENT_GRANTS_TABLE)
            .insert({ tenant_id: tenantId, class: row.class, granted_by: row.grantedBy, granted_at: row.grantedAt.toISOString(), method: row.method, evidence: row.evidence })
            .select(GRANT_COLS)
            .single(),
        );
        if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toGrant(raw, row.tenantSlug);
      }),

    activeGrant: (tenantSlug, cls) =>
      run("gbp.activeGrant", async () => {
        const op = "gbp.activeGrant";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return null;
        const raw = await one(
          op,
          RawGrant,
          client
            .from(CONSENT_GRANTS_TABLE)
            .select(GRANT_COLS)
            .eq("tenant_id", tenantId)
            .eq("class", cls)
            .eq("method", "portal_toggle")
            .is("revoked_at", null)
            .order("granted_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle(),
        );
        return raw ? toGrant(raw, tenantSlug) : null;
      }),

    revokeGrants: (tenantSlug, classes, when) =>
      run("gbp.revokeGrants", async () => {
        const op = "gbp.revokeGrants";
        if (classes.length === 0) return;
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return;
        // The 0001 trigger refuses a second revoke, so only live rows are touched.
        await exec(
          op,
          client.from(CONSENT_GRANTS_TABLE).update({ revoked_at: when.toISOString() }).eq("tenant_id", tenantId).eq("method", "portal_toggle").in("class", [...classes]).is("revoked_at", null),
        );
      }),

    logAction: (row) =>
      run("gbp.logAction", async () => {
        const op = "gbp.logAction";
        // INV-1, before any request: the column is NOT NULL and so is this.
        if (!row.consentGrantId) throw new DbError("constraint", op, {}, "action_log.consent_grant_id is NOT NULL");
        const tenantId = await tenantIdFor(op, row.tenantSlug);
        const raw = await one(
          op,
          RawAction,
          client
            .from(ACTION_LOG_TABLE)
            .insert({
              tenant_id: tenantId,
              consent_grant_id: row.consentGrantId,
              class: row.class,
              action: row.action,
              target: row.target,
              payload: row.payload ?? null,
              performed_at: row.performedAt.toISOString(),
            })
            .select(ACTION_COLS)
            .single(),
        );
        if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toAction(raw, row.tenantSlug);
      }),

    actions: (tenantSlug) =>
      run("gbp.actions", async () => {
        const op = "gbp.actions";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawAction, (from, to) =>
          client.from(ACTION_LOG_TABLE).select(ACTION_COLS).eq("tenant_id", tenantId).order("performed_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return uniqueById(raws).map((r) => toAction(r, tenantSlug));
      }),

    markNotified: (tenantSlug, actionId, at) =>
      run("gbp.markNotified", async () => {
        const op = "gbp.markNotified";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null || !isUuid(actionId)) return;
        await exec(op, client.from(ACTION_LOG_TABLE).update({ notified_at: at.toISOString() }).eq("id", actionId).eq("tenant_id", tenantId).is("notified_at", null));
      }),

    recentWrites: (limit) =>
      run("gbp.recentWrites", async () => {
        const raws = await rows(
          "gbp.recentWrites",
          RawActionWithSlug,
          client
            .from(ACTION_LOG_TABLE)
            .select(`${ACTION_COLS}, tenants!inner(slug)`)
            .in("action", [...PROFILE_WRITE_ACTIONS])
            .order("performed_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(limit),
        );
        return raws.map((r) => toAction(r, slugOf(r.tenants)));
      }),

    replaceReviews: (connectionId, reviews) =>
      run("gbp.replaceReviews", async () => {
        const op = "gbp.replaceReviews";
        // One fetch, one date: a mixed set would let the newest row's date
        // extend older Content's life (compliance finding 5 on PR #199, INV-6).
        const when = reviews[0]?.fetchedAt ?? new Date();
        if (reviews.some((r) => r.fetchedAt.getTime() !== when.getTime())) throw new DbError("invalid_request", op, {}, "Every cached review of one write carries the same fetch time.");
        await cache(op, connectionId, when, reviews, null);
      }),

    reviews: (connectionId) =>
      run("gbp.reviews", async () => {
        const raws = await rows("gbp.reviews", RawReview, client.from(REVIEWS_TABLE).select(REVIEW_COLS).eq("connection_id", connectionId).order("created_at_google", { ascending: false }));
        return raws.map(toReview);
      }),

    // A plain delete: `gbp_cache_reviews` refuses a write once the grant is gone. 0046 grants it to service_role.
    deleteReviews: (connectionId, reviewIds) =>
      run("gbp.deleteReviews", async () => {
        for (let i = 0; i < reviewIds.length; i += 100) {
          await exec("gbp.deleteReviews", client.from(REVIEWS_TABLE).delete().eq("connection_id", connectionId).in("id", reviewIds.slice(i, i + 100)));
        }
      }),

    purgeBefore: (cutoff) =>
      run("gbp.purgeBefore", async () => {
        const op = "gbp.purgeBefore";
        const { data } = await exec(op, client.rpc(PURGE_GBP_CONTENT_RPC, { p_cutoff: cutoff.toISOString() }));
        const parsed = z.number().int().nonnegative().safeParse(data);
        if (!parsed.success) throw new DbError("malformed_response", op, {}, "The purge's answer is not a count.");
        return parsed.data;
      }),
  };
}
