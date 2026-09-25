import { DbError } from "@/lib/providers/db/errors";
import {
  SITE_PHOTOS_ACTION_CLASS,
  type OwnerMediaReviewTable,
  type ReviewTables,
  type SitePhotoActionRow,
  type SitePhotoActionsTable,
} from "./review-tables";
import { LIVE_OWNER_PHOTOS_PER_TENANT, PHOTOS_PER_SLOT } from "./token";
import {
  ownerMasterPath,
  PHOTO_LINK_METHOD,
  SITE_PHOTOS_CLASS,
  type OwnerMediaRow,
  type PhotoRequestRow,
  type PhotoTables,
  type SitePhotoGrantRow,
} from "./tables";

/**
 * The photo tables over one in-process state object: the shape both the
 * files backend (`./files.ts`, one JSON document on disk) and the memory
 * tables (`./testing.ts`) share. Not a database and not proof of one: it
 * mirrors the rules of migration 0012 a caller can observe (the one open link
 * per tenant, set-once death marks, the grant pointer's rules, the owner
 * media trigger's liveness, grant and cap checks, idempotency by content
 * digest), so files mode and the unit tests behave as the database will.
 * The scratch-Postgres suite (`photos.pg.test.ts`) is where 0012 itself is
 * proven.
 *
 * Errors are `DbError` with the kinds the provider uses: `not_found` for an
 * unknown slug or row, `conflict` for a unique violation, `refused` where
 * 0012's triggers raise.
 */

export interface StoredPhotoRequest extends PhotoRequestRow {
  readonly tokenSha256: string;
}

export interface PhotoState {
  version: 1;
  requests: StoredPhotoRequest[];
  grants: SitePhotoGrantRow[];
  media: OwnerMediaRow[];
  /**
   * `action_log` rows of class site_photos (slice B). Optional in the type
   * because a slice A document on disk has none; every reader treats a
   * missing list as empty.
   */
  actions?: SitePhotoActionRow[];
}

export function emptyPhotoState(): PhotoState {
  return { version: 1, requests: [], grants: [], media: [], actions: [] };
}

/**
 * How the tables reach the state. `read` and `write` run the function
 * synchronously against the state they hold; `write` persists what the
 * function left. A function that throws persists nothing.
 */
export interface PhotoStateAccess {
  read<T>(fn: (state: PhotoState) => T): Promise<T>;
  write<T>(fn: (state: PhotoState) => T): Promise<T>;
}

/** Slug to `tenants.id`, or null for a slug with no tenant. */
export type TenantIdResolver = (slug: string) => Promise<string | null>;

const clone = <T>(value: T): T => structuredClone(value);

function publicRequest(row: StoredPhotoRequest): PhotoRequestRow {
  const { tokenSha256: _digest, ...rest } = row;
  return clone(rest);
}

const isOpen = (r: PhotoRequestRow) => r.completedAt === null && r.revokedAt === null && r.supersededAt === null;

export function photoTablesOverState(access: PhotoStateAccess, tenantIdOf: TenantIdResolver, now: () => Date = () => new Date()): PhotoTables {
  async function tenant(slug: string, op: string): Promise<string> {
    const id = await tenantIdOf(slug);
    if (!id) throw new DbError("not_found", op);
    return id;
  }

  function requestFor(state: PhotoState, slug: string, requestId: string, op: string): StoredPhotoRequest {
    const found = state.requests.find((r) => r.id === requestId && r.slug === slug);
    if (!found) throw new DbError("not_found", op);
    return found;
  }

  function replace(state: PhotoState, next: StoredPhotoRequest): void {
    state.requests = state.requests.map((r) => (r.id === next.id ? next : r));
  }

  return {
    photoRequests: {
      async mint(slug, input) {
        const tenantId = await tenant(slug, "photoRequests.mint");
        return access.write((state) => {
          if (state.requests.some((r) => r.tokenSha256 === input.tokenSha256 || r.id === input.id)) {
            throw new DbError("conflict", "photoRequests.mint", { code: "23505", constraint: "photo_requests_token_sha256_key" });
          }
          let superseded = 0;
          state.requests = state.requests.map((r) => {
            if (r.tenantId !== tenantId || !isOpen(r)) return r;
            superseded += 1;
            return { ...r, supersededAt: input.createdAt };
          });
          const row: StoredPhotoRequest = {
            id: input.id,
            tenantId,
            slug,
            pack: input.pack,
            accountId: input.accountId,
            createdAt: input.createdAt,
            expiresAt: input.expiresAt,
            maxPhotos: input.maxPhotos,
            completedAt: null,
            revokedAt: null,
            supersededAt: null,
            consentGrantId: null,
            tokenSha256: input.tokenSha256,
          };
          state.requests.push(row);
          return { request: publicRequest(row), superseded };
        });
      },

      async getByTokenSha256(tokenSha256) {
        return access.read((state) => {
          const row = state.requests.find((r) => r.tokenSha256 === tokenSha256);
          return row ? publicRequest(row) : null;
        });
      },

      async attachGrant(slug, requestId, grantId) {
        return access.write((state) => {
          const row = requestFor(state, slug, requestId, "photoRequests.attachGrant");
          const grant = state.grants.find((g) => g.id === grantId);
          if (
            !grant ||
            grant.tenantId !== row.tenantId ||
            grant.revokedAt !== null ||
            !grant.grantedBy.startsWith(`${PHOTO_LINK_METHOD}:${row.id} `)
          ) {
            throw new DbError("refused", "photoRequests.attachGrant", { code: "P0001" });
          }
          const next = { ...row, consentGrantId: grantId };
          replace(state, next);
          return publicRequest(next);
        });
      },

      async markDone(slug, requestId, at) {
        return access.write((state) => {
          const row = requestFor(state, slug, requestId, "photoRequests.markDone");
          if (row.completedAt !== null) return publicRequest(row);
          const next = { ...row, completedAt: at };
          replace(state, next);
          return publicRequest(next);
        });
      },

      async revokeOpen(slug, at) {
        const tenantId = await tenant(slug, "photoRequests.revokeOpen");
        return access.write((state) => {
          let revoked = 0;
          state.requests = state.requests.map((r) => {
            if (r.tenantId !== tenantId || !isOpen(r)) return r;
            revoked += 1;
            return { ...r, revokedAt: at };
          });
          return { revoked };
        });
      },
    },

    sitePhotoGrants: {
      async insert(slug, input) {
        const tenantId = await tenant(slug, "sitePhotoGrants.insert");
        return access.write((state) => {
          if (state.grants.some((g) => g.id === input.id)) {
            throw new DbError("conflict", "sitePhotoGrants.insert", { code: "23505", constraint: "consent_grants_pkey" });
          }
          const row: SitePhotoGrantRow = {
            id: input.id,
            tenantId,
            slug,
            class: SITE_PHOTOS_CLASS,
            method: PHOTO_LINK_METHOD,
            grantedBy: input.grantedBy,
            grantedAt: input.grantedAt,
            evidence: input.evidence,
            revokedAt: null,
          };
          state.grants.push(row);
          return clone(row);
        });
      },

      async getById(slug, id) {
        return access.read((state) => {
          const row = state.grants.find((g) => g.id === id && g.slug === slug);
          return row ? clone(row) : null;
        });
      },
    },

    ownerMedia: {
      async insertPending(slug, input) {
        const tenantId = await tenant(slug, "ownerMedia.insertPending");
        return access.write((state) => {
          const existing = state.media.find((m) => m.tenantId === tenantId && m.contentSha256 === input.contentSha256);
          if (existing) return { inserted: false, media: clone(existing) };

          if (input.storagePath !== ownerMasterPath(tenantId, input.id)) {
            throw new DbError("constraint", "ownerMedia.insertPending", { code: "23514", constraint: "media_owner_upload_record" });
          }
          const request = state.requests.find((r) => r.id === input.photoRequestId);
          const refuse = () => new DbError("refused", "ownerMedia.insertPending", { code: "P0001" });
          if (!request || request.tenantId !== tenantId) throw refuse();
          if (!isOpen(request) || Date.parse(request.expiresAt) <= now().getTime()) throw refuse();
          if (request.consentGrantId === null || request.consentGrantId !== input.consentGrantId) throw refuse();
          const onLink = state.media.filter((m) => m.photoRequestId === request.id);
          if (onLink.length >= request.maxPhotos) throw refuse();
          if (onLink.filter((m) => m.slot === input.slot).length >= PHOTOS_PER_SLOT) throw refuse();
          const live = state.media.filter((m) => m.tenantId === tenantId && (m.reviewStatus === "pending" || m.reviewStatus === "approved"));
          if (live.length >= LIVE_OWNER_PHOTOS_PER_TENANT) throw refuse();

          const row: OwnerMediaRow = {
            ...input,
            tenantId,
            slug,
            license: "owner_upload",
            reviewStatus: "pending",
            reviewedAt: null,
            reviewedBy: null,
            createdAt: now().toISOString(),
          };
          state.media.push(row);
          return { inserted: true, media: clone(row) };
        });
      },

      async findByContentSha256(slug, contentSha256) {
        return access.read((state) => {
          const row = state.media.find((m) => m.slug === slug && m.contentSha256 === contentSha256);
          return row ? clone(row) : null;
        });
      },

      async getById(slug, id) {
        return access.read((state) => {
          const row = state.media.find((m) => m.slug === slug && m.id === id);
          return row ? clone(row) : null;
        });
      },

      async markWithdrawn(slug, id, act) {
        return access.write((state) => {
          const row = state.media.find((m) => m.slug === slug && m.id === id);
          if (!row) throw new DbError("not_found", "ownerMedia.markWithdrawn");
          if (row.reviewStatus === "withdrawn") return clone(row);
          const next: OwnerMediaRow = { ...row, reviewStatus: "withdrawn", reviewedAt: act.at, reviewedBy: act.withdrawnBy };
          state.media = state.media.map((m) => (m.id === id ? next : m));
          return clone(next);
        });
      },

      async listByRequest(slug, requestId) {
        return access.read((state) =>
          state.media
            .filter((m) => m.slug === slug && m.photoRequestId === requestId)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
            .map(clone),
        );
      },

      async countLive(slug) {
        return access.read(
          (state) => state.media.filter((m) => m.slug === slug && (m.reviewStatus === "pending" || m.reviewStatus === "approved")).length,
        );
      },
    },
  };
}

/**
 * The slice B review and action-log tables over the same state, mirroring
 * what the provider will do against 0011, 0012 and 0001: approve and reject
 * move only from pending (a repeat returns the row unchanged, any other
 * source status is `conflict`), withdrawn stays terminal, and an action row
 * needs a site_photos grant of its own tenant, is append only, and takes
 * `notifiedAt` once.
 */
export function reviewTablesOverState(access: PhotoStateAccess, tenantIdOf: TenantIdResolver): ReviewTables {
  async function tenant(slug: string, op: string): Promise<string> {
    const id = await tenantIdOf(slug);
    if (!id) throw new DbError("not_found", op);
    return id;
  }

  function move(op: string, to: "approved" | "rejected") {
    return async (slug: string, id: string, act: { reviewedBy: string; at: string }): Promise<OwnerMediaRow> =>
      access.write((state) => {
        const row = state.media.find((m) => m.slug === slug && m.id === id);
        if (!row) throw new DbError("not_found", op);
        if (row.reviewStatus === to) return clone(row);
        if (row.reviewStatus !== "pending") throw new DbError("conflict", op, { code: "P0001" });
        const next: OwnerMediaRow = { ...row, reviewStatus: to, reviewedAt: act.at, reviewedBy: act.reviewedBy };
        state.media = state.media.map((m) => (m.id === id ? next : m));
        return clone(next);
      });
  }

  const ownerReview: OwnerMediaReviewTable = {
    approve: move("ownerMedia.approve", "approved"),
    reject: move("ownerMedia.reject", "rejected"),
    async listByStatus(slug, status) {
      return access.read((state) =>
        state.media
          .filter((m) => m.slug === slug && m.reviewStatus === status)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map(clone),
      );
    },
  };

  const siteActions: SitePhotoActionsTable = {
    async insert(slug, input) {
      const tenantId = await tenant(slug, "sitePhotoActions.insert");
      return access.write((state) => {
        const actions = (state.actions ??= []);
        if (actions.some((a) => a.id === input.id)) {
          throw new DbError("conflict", "sitePhotoActions.insert", { code: "23505", constraint: "action_log_pkey" });
        }
        const grant = state.grants.find((g) => g.id === input.consentGrantId);
        // 0001's foreign key, plus the provider's class and tenant check.
        if (!grant) throw new DbError("constraint", "sitePhotoActions.insert", { code: "23503", constraint: "action_log_consent_grant_id_fkey" });
        if (grant.tenantId !== tenantId || grant.class !== SITE_PHOTOS_ACTION_CLASS) {
          throw new DbError("refused", "sitePhotoActions.insert", { code: "P0001" });
        }
        const row: SitePhotoActionRow = {
          id: input.id,
          tenantId,
          slug,
          consentGrantId: input.consentGrantId,
          class: SITE_PHOTOS_ACTION_CLASS,
          action: input.action,
          target: input.target,
          payload: clone(input.payload),
          performedAt: input.performedAt,
          notifiedAt: null,
        };
        actions.push(row);
        return clone(row);
      });
    },

    async markNotified(slug, id, at) {
      return access.write((state) => {
        const actions = (state.actions ??= []);
        const row = actions.find((a) => a.slug === slug && a.id === id);
        if (!row) throw new DbError("not_found", "sitePhotoActions.markNotified");
        if (row.notifiedAt !== null) return clone(row);
        const next: SitePhotoActionRow = { ...row, notifiedAt: at };
        state.actions = actions.map((a) => (a.id === id ? next : a));
        return clone(next);
      });
    },

    async listBySlug(slug) {
      return access.read((state) =>
        (state.actions ?? [])
          .filter((a) => a.slug === slug)
          .sort((a, b) => a.performedAt.localeCompare(b.performedAt) || a.id.localeCompare(b.id))
          .map(clone),
      );
    },
  };

  return { ownerReview, siteActions };
}
