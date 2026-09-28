/**
 * The owner photo tables of the in-memory database (`fakeDb`): photo links,
 * `site_photos` grants and owner `media` rows. Migration 0012, ADR-0019
 * decisions 1, 3, 4 and 5.
 *
 * Parity with `postgresDb` where a caller can tell, which is 0012's rules as
 * they surface through the adapter:
 *   - `photo_requests`: the digest shape, the account foreign key, the
 *     1 to 24 cap and the 14-day expiry CHECKs, unique digest and id; the
 *     mint supersedes every open link of the tenant first; done, revoked
 *     and superseded are set once; the grant pointer moves only to a live
 *     `site_photos` `photo_link` grant of the same tenant naming this link,
 *     else `refused` (the guard trigger's P0001);
 *   - `consent_grants`: class and method fixed by the namespace, unique id;
 *     a read never returns another class, method or tenant;
 *   - `media` with licence `owner_upload`: the guard trigger's refusals
 *     (link of another tenant, dead or expired link, a grant that is not the
 *     link's current one, 24 per link, 3 per slot, 60 live per tenant) as
 *     `refused` before the record CHECK (`media_owner_upload_record`,
 *     `constraint`), as Postgres runs a BEFORE trigger before CHECKs;
 *     idempotent by (tenant, content digest) and by (link, client upload id),
 *     the two unique indexes; withdrawn is terminal.
 *
 * Not proof. `photos.pg.test.ts` runs the real adapter against 0012 itself.
 */

import { DbError } from "./errors";
import {
  CLIENT_UPLOAD_ID_PATTERN,
  isInstantString,
  isUuid,
  nonBlank,
  OWNER_PHOTOS_LIVE_PER_TENANT,
  OWNER_PHOTOS_PER_SLOT,
  ownerUploadRecordPasses,
  PHOTO_REQUEST_MAX_PHOTOS,
  photoRequestTtlPasses,
  SHA256_HEX,
  stockActorProblem,
} from "./rules";
import {
  ACTION_LOG_CLASSES,
  PHOTO_LINK_METHOD,
  SITE_PHOTOS_ACTION_CLASS,
  SITE_PHOTOS_CLASS,
  type ActionLogClass,
  type ActionLogOpsRow,
  type Jsonb,
  type OwnerMediaOpsReads,
  type OwnerMediaReviewTable,
  type OwnerMediaRow,
  type OwnerMediaTable,
  type OwnerReviewAct,
  type OwnerReviewStatus,
  type PhotoRequestRow,
  type PhotoRequestsTable,
  type SitePhotoActionRow,
  type SitePhotoActionsOpsReads,
  type SitePhotoActionsTable,
  type SitePhotoGrantRow,
  type SitePhotoGrantsTable,
  type TenantRow,
} from "./types";

/** What the photo tables need from the rest of the fake. */
export interface FakePhotoContext {
  readonly now: () => Date;
  /** The tenant for a slug, or `not_found` under `op`. */
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
  hasAccount(id: string): boolean;
}

export interface FakePhotoTables {
  readonly photoRequests: PhotoRequestsTable;
  readonly sitePhotoGrants: SitePhotoGrantsTable;
  readonly ownerMedia: OwnerMediaTable & OwnerMediaReviewTable & OwnerMediaOpsReads;
  readonly sitePhotoActions: SitePhotoActionsTable & SitePhotoActionsOpsReads;
  /**
   * Test affordance, not on `Db`: an `action_log` row of any class, as a
   * Phase 3 writer would leave it, so the W2 contract can prove the ops read
   * lists every class. The fake holds no Google-class grants, so the grant id
   * is taken as given (a lowercase uuid) and not checked.
   */
  seedActionLog(op: string, row: FakeActionLogSeed): void;
  counts(): { photoRequests: number; sitePhotoGrants: number; ownerMedia: number; sitePhotoActions: number };
  /**
   * The purge blockers these tables hold for one tenant, with 0019's labels
   * in `tenant_purge_blockers`' order: `consent_grants`, `action_log`,
   * `photo_requests`, `owner_media`. For the fake `previewPurge` only.
   */
  purgeBlockersOf(tenantId: string): string[];
}

/** One seeded `action_log` row (`FakeDbSeed.actionLog`). */
export interface FakeActionLogSeed {
  readonly id: string;
  readonly slug: string;
  readonly class: ActionLogClass;
  readonly consentGrantId: string;
  readonly action: string;
  readonly target?: string | null;
  readonly payload?: Jsonb;
  readonly performedAt: string;
  readonly notifiedAt?: string | null;
}

type RequestRecord = Omit<PhotoRequestRow, "slug"> & { readonly tokenSha256: string };
type GrantRecord = Omit<SitePhotoGrantRow, "slug">;
type MediaRecord = Omit<OwnerMediaRow, "slug">;
/** An `action_log` row of any class; the `sitePhotoActions` table surface reads only class site_photos. */
type ActionRecord = Omit<SitePhotoActionRow, "slug" | "class"> & { readonly class: ActionLogClass };

const OWNER_REVIEW_STATUSES: ReadonlySet<string> = new Set<OwnerReviewStatus>(["pending", "approved", "rejected", "withdrawn"]);

const clone = <T>(value: T): T => structuredClone(value);

function stamp(op: string, value: string): string {
  if (!isInstantString(value)) throw new DbError("constraint", op, { code: "22007" }, "Not a timestamp.");
  return new Date(value).toISOString();
}

/** Raises what Postgres would. 22P02 (a bad uuid literal) names no constraint there, so none here. */
function check(ok: boolean, op: string, constraint: string, code = "23514"): void {
  if (ok) return;
  const named = code === "22P02" ? null : constraint;
  throw new DbError(code === "23505" ? "conflict" : "constraint", op, { code, constraint: named });
}

/** The guard triggers' P0001, which carries no constraint name. */
function refused(op: string, detail: string): DbError {
  return new DbError("refused", op, { code: "P0001" }, detail);
}

const isOpen = (r: RequestRecord) => r.completedAt === null && r.revokedAt === null && r.supersededAt === null;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function fakePhotoTables(ctx: FakePhotoContext): FakePhotoTables {
  const requests = new Map<string, RequestRecord>(); // by id
  const grants = new Map<string, GrantRecord>(); // by id
  const media = new Map<string, MediaRecord>(); // by id
  // action_log rows, by id, in insertion order. Only class site_photos is
  // written through the table surface; other classes come from the seed.
  const actions = new Map<string, ActionRecord>();
  const isSitePhotos = (a: ActionRecord): a is ActionRecord & { class: typeof SITE_PHOTOS_ACTION_CLASS } => a.class === SITE_PHOTOS_ACTION_CLASS;

  function requestRow(record: RequestRecord): PhotoRequestRow {
    const { tokenSha256: _digest, ...rest } = record;
    return clone({ ...rest, slug: ctx.slugOf(record.tenantId) });
  }

  const grantRow = (record: GrantRecord): SitePhotoGrantRow => clone({ ...record, slug: ctx.slugOf(record.tenantId) });
  const mediaRow = (record: MediaRecord): OwnerMediaRow => clone({ ...record, slug: ctx.slugOf(record.tenantId) });
  const actionRow = (record: ActionRecord & { class: typeof SITE_PHOTOS_ACTION_CLASS }): SitePhotoActionRow =>
    clone({ ...record, slug: ctx.slugOf(record.tenantId) });

  function requestOf(op: string, slug: string, requestId: string): RequestRecord {
    const tenant = ctx.tenantOrThrow(op, slug);
    const found = isUuid(requestId) ? requests.get(requestId) : undefined;
    if (!found || found.tenantId !== tenant.id) throw new DbError("not_found", op, {}, "No photo link with that id for that tenant.");
    return found;
  }

  function mediaOf(slug: string, id: string): MediaRecord | undefined {
    const tenant = ctx.tenantBySlug(slug);
    const found = isUuid(id) ? media.get(id) : undefined;
    return tenant && found && found.tenantId === tenant.id ? found : undefined;
  }

  const photoRequests: PhotoRequestsTable = {
    async mint(slug, input) {
      const op = "photoRequests.mint";
      const tenant = ctx.tenantOrThrow(op, slug);
      check(isUuid(input.id), op, "photo_requests_pkey", "22P02");
      check(SHA256_HEX.test(input.tokenSha256), op, "photo_requests_token_sha256_shape");
      check(Number.isInteger(input.maxPhotos) && input.maxPhotos >= 1 && input.maxPhotos <= PHOTO_REQUEST_MAX_PHOTOS, op, "photo_requests_max_photos_range");
      const createdAt = stamp(op, input.createdAt);
      const expiresAt = stamp(op, input.expiresAt);
      check(photoRequestTtlPasses(createdAt, expiresAt), op, "photo_requests_ttl_cap");
      check(ctx.hasAccount(input.accountId), op, "photo_requests_account_id_fkey", "23503");
      check(!requests.has(input.id), op, "photo_requests_pkey", "23505");
      for (const r of requests.values()) check(r.tokenSha256 !== input.tokenSha256, op, "photo_requests_token_sha256_key", "23505");

      let superseded = 0;
      for (const [id, r] of requests) {
        if (r.tenantId === tenant.id && isOpen(r)) {
          requests.set(id, { ...r, supersededAt: createdAt });
          superseded += 1;
        }
      }
      const record: RequestRecord = {
        id: input.id,
        tenantId: tenant.id,
        pack: input.pack,
        accountId: input.accountId,
        createdAt,
        expiresAt,
        maxPhotos: input.maxPhotos,
        completedAt: null,
        revokedAt: null,
        supersededAt: null,
        consentGrantId: null,
        tokenSha256: input.tokenSha256,
      };
      requests.set(record.id, record);
      return { request: requestRow(record), superseded };
    },

    async getByTokenSha256(tokenSha256) {
      if (!SHA256_HEX.test(tokenSha256)) return null;
      for (const r of requests.values()) if (r.tokenSha256 === tokenSha256) return requestRow(r);
      return null;
    },

    async attachGrant(slug, requestId, grantId) {
      const op = "photoRequests.attachGrant";
      const record = requestOf(op, slug, requestId);
      if (record.consentGrantId === grantId) return requestRow(record);
      const grant = isUuid(grantId) ? grants.get(grantId) : undefined;
      if (
        !grant ||
        grant.tenantId !== record.tenantId ||
        grant.revokedAt !== null ||
        !grant.grantedBy.startsWith(`${PHOTO_LINK_METHOD}:${record.id} `)
      ) {
        throw refused(op, "The grant is not a live site_photos photo_link grant of this tenant naming this link.");
      }
      const next = { ...record, consentGrantId: grantId };
      requests.set(record.id, next);
      return requestRow(next);
    },

    async markDone(slug, requestId, at) {
      const op = "photoRequests.markDone";
      const record = requestOf(op, slug, requestId);
      if (record.completedAt !== null) return requestRow(record);
      const next = { ...record, completedAt: stamp(op, at) };
      requests.set(record.id, next);
      return requestRow(next);
    },

    async revokeOpen(slug, at) {
      const op = "photoRequests.revokeOpen";
      const tenant = ctx.tenantOrThrow(op, slug);
      const when = stamp(op, at);
      let revoked = 0;
      for (const [id, r] of requests) {
        if (r.tenantId === tenant.id && isOpen(r)) {
          requests.set(id, { ...r, revokedAt: when });
          revoked += 1;
        }
      }
      return { revoked };
    },
  };

  const sitePhotoGrants: SitePhotoGrantsTable = {
    async insert(slug, input) {
      const op = "sitePhotoGrants.insert";
      const tenant = ctx.tenantOrThrow(op, slug);
      check(isUuid(input.id), op, "consent_grants_pkey", "22P02");
      check(!grants.has(input.id), op, "consent_grants_pkey", "23505");
      const record: GrantRecord = {
        id: input.id,
        tenantId: tenant.id,
        class: SITE_PHOTOS_CLASS,
        method: PHOTO_LINK_METHOD,
        grantedBy: input.grantedBy,
        grantedAt: stamp(op, input.grantedAt),
        evidence: input.evidence,
        revokedAt: null,
      };
      grants.set(record.id, record);
      return grantRow(record);
    },

    async getById(slug, id) {
      const tenant = ctx.tenantBySlug(slug);
      const found = isUuid(id) ? grants.get(id) : undefined;
      return tenant && found && found.tenantId === tenant.id ? grantRow(found) : null;
    },
  };

  function findBySha(tenantId: string, contentSha256: string): MediaRecord | undefined {
    for (const m of media.values()) if (m.tenantId === tenantId && m.contentSha256 === contentSha256) return m;
    return undefined;
  }

  /**
   * approve and reject: the postgres adapter's update filtered on pending,
   * then the re-read rule (not_found, unchanged when already there, else
   * conflict). 0012's guard keeps withdrawn terminal; the filter means the
   * guard is never reached from here, as in postgres.
   */
  function moveOwner(op: string, slug: string, id: string, to: "approved" | "rejected", act: OwnerReviewAct): OwnerMediaRow {
    const problem = stockActorProblem({ reviewedBy: act.reviewedBy, reviewedAt: act.at });
    if (problem) throw new DbError("invalid_request", op, {}, `The ${problem} field is blank or not a valid time.`);
    ctx.tenantOrThrow(op, slug);
    const found = mediaOf(slug, id);
    if (!found) throw new DbError("not_found", op, {}, "No owner photo with that id for that tenant.");
    if (found.reviewStatus === to) return mediaRow(found);
    if (found.reviewStatus !== "pending") throw new DbError("conflict", op, {}, "The owner photo is not pending.");
    const next: MediaRecord = { ...found, reviewStatus: to, reviewedAt: stamp(op, act.at), reviewedBy: act.reviewedBy };
    media.set(found.id, next);
    return mediaRow(next);
  }

  const ownerMedia: OwnerMediaTable & OwnerMediaReviewTable & OwnerMediaOpsReads = {
    async insertPending(slug, input) {
      const op = "ownerMedia.insertPending";
      const tenant = ctx.tenantOrThrow(op, slug);
      const existing = findBySha(tenant.id, input.contentSha256);
      if (existing) return { inserted: false, media: mediaRow(existing) };
      if (input.clientUploadId !== null) {
        for (const m of media.values()) {
          if (m.photoRequestId === input.photoRequestId && m.clientUploadId === input.clientUploadId) return { inserted: false, media: mediaRow(m) };
        }
      }
      check(isUuid(input.id), op, "media_pkey", "22P02");
      check(isUuid(input.photoRequestId), op, "media_photo_request_id_fkey", "22P02");
      check(isUuid(input.consentGrantId), op, "media_consent_grant_id_fkey", "22P02");

      // media_owner_upload_guard, BEFORE INSERT: runs ahead of every CHECK.
      const request = requests.get(input.photoRequestId);
      if (!request || request.tenantId !== tenant.id) throw refused(op, "An owner upload names a photo link of its own tenant.");
      if (!isOpen(request) || Date.parse(request.expiresAt) <= ctx.now().getTime()) throw refused(op, "The photo link is not live.");
      if (request.consentGrantId === null || request.consentGrantId !== input.consentGrantId) {
        throw refused(op, "An owner upload carries its link's current consent grant.");
      }
      const onLink = [...media.values()].filter((m) => m.photoRequestId === request.id);
      if (onLink.length >= request.maxPhotos) throw refused(op, "The photo link has accepted its photos.");
      if (onLink.filter((m) => m.slot === input.slot).length >= OWNER_PHOTOS_PER_SLOT) throw refused(op, "A slot takes at most 3 photos per link.");
      const live = [...media.values()].filter((m) => m.tenantId === tenant.id && (m.reviewStatus === "pending" || m.reviewStatus === "approved"));
      if (live.length >= OWNER_PHOTOS_LIVE_PER_TENANT) throw refused(op, "A tenant holds at most 60 pending or approved owner photos.");

      check(nonBlank(input.altText), op, "media_alt_text_check");
      check(ownerUploadRecordPasses(tenant.id, input), op, "media_owner_upload_record");
      check(input.clientUploadId === null || CLIENT_UPLOAD_ID_PATTERN.test(input.clientUploadId), op, "media_owner_upload_record");
      check(!media.has(input.id), op, "media_pkey", "23505");

      const record: MediaRecord = {
        id: input.id,
        tenantId: tenant.id,
        slot: input.slot,
        storagePath: input.storagePath,
        altText: input.altText,
        license: "owner_upload",
        reviewStatus: "pending",
        reviewedAt: null,
        reviewedBy: null,
        consentGrantId: input.consentGrantId,
        photoRequestId: input.photoRequestId,
        width: input.width,
        height: input.height,
        bytes: input.bytes,
        contentSha256: input.contentSha256,
        clientUploadId: input.clientUploadId,
        createdAt: ctx.now().toISOString(),
      };
      media.set(record.id, record);
      return { inserted: true, media: mediaRow(record) };
    },

    async findByContentSha256(slug, contentSha256) {
      const tenant = ctx.tenantBySlug(slug);
      if (!tenant || !SHA256_HEX.test(contentSha256)) return null;
      const found = findBySha(tenant.id, contentSha256);
      return found ? mediaRow(found) : null;
    },

    async getById(slug, id) {
      const found = mediaOf(slug, id);
      return found ? mediaRow(found) : null;
    },

    async markWithdrawn(slug, id, act) {
      const op = "ownerMedia.markWithdrawn";
      const problem = stockActorProblem({ withdrawnBy: act.withdrawnBy, withdrawnAt: act.at });
      if (problem) throw new DbError("invalid_request", op, {}, `The ${problem} field is blank or not a valid time.`);
      ctx.tenantOrThrow(op, slug);
      const found = mediaOf(slug, id);
      if (!found) throw new DbError("not_found", op, {}, "No owner photo with that id for that tenant.");
      if (found.reviewStatus === "withdrawn") return mediaRow(found);
      const next: MediaRecord = { ...found, reviewStatus: "withdrawn", reviewedAt: stamp(op, act.at), reviewedBy: act.withdrawnBy };
      media.set(found.id, next);
      return mediaRow(next);
    },

    async listByRequest(slug, requestId) {
      const tenant = ctx.tenantBySlug(slug);
      if (!tenant) return [];
      return [...media.values()]
        .filter((m) => m.tenantId === tenant.id && m.photoRequestId === requestId)
        // Stable over insertion order, which is what postgres's microsecond
        // created_at gives for rows written one after another.
        .sort((a, b) => byText(a.createdAt, b.createdAt))
        .map(mediaRow);
    },

    async countLive(slug) {
      const tenant = ctx.tenantBySlug(slug);
      if (!tenant) return 0;
      return [...media.values()].filter((m) => m.tenantId === tenant.id && (m.reviewStatus === "pending" || m.reviewStatus === "approved")).length;
    },

    async approve(slug, id, act) {
      return moveOwner("ownerMedia.approve", slug, id, "approved", act);
    },

    async reject(slug, id, act) {
      return moveOwner("ownerMedia.reject", slug, id, "rejected", act);
    },

    async listByStatus(slug, status) {
      if (!OWNER_REVIEW_STATUSES.has(status)) throw new DbError("invalid_request", "ownerMedia.listByStatus", {}, "Unknown review status.");
      const tenant = ctx.tenantBySlug(slug);
      if (!tenant) return [];
      return [...media.values()]
        .filter((m) => m.tenantId === tenant.id && m.reviewStatus === status)
        .sort((a, b) => byText(a.createdAt, b.createdAt))
        .map(mediaRow);
    },

    async listForOps({ reviewStatus }) {
      if (!OWNER_REVIEW_STATUSES.has(reviewStatus)) throw new DbError("invalid_request", "ownerMedia.listForOps", {}, "Unknown review status.");
      return [...media.values()]
        .filter((m) => m.reviewStatus === reviewStatus)
        .sort((a, b) => byText(a.createdAt, b.createdAt))
        .map((m) => ({
          slug: ctx.slugOf(m.tenantId),
          mediaId: m.id,
          slot: m.slot,
          width: m.width,
          height: m.height,
          bytes: m.bytes,
          reviewStatus: m.reviewStatus,
          photoRequestId: m.photoRequestId,
          createdAt: m.createdAt,
        }))
        .sort((a, b) => byText(a.slug, b.slug));
    },
  };

  /**
   * action_log of class site_photos: 0001's shape and trigger (append only,
   * notified_at once from null), its foreign key to consent_grants, and the
   * provider's own check that the grant is a site_photos grant of the same
   * tenant. Only site_photos grants live in this fake, so a grant of another
   * class is unrepresentable here; `photos.pg.test.ts` proves that refusal
   * against a real Google-class grant.
   */
  const sitePhotoActions: SitePhotoActionsTable & SitePhotoActionsOpsReads = {
    async insert(slug, input) {
      const op = "sitePhotoActions.insert";
      check(isUuid(input.id), op, "action_log_pkey", "22P02");
      const performedAt = stamp(op, input.performedAt);
      const tenant = ctx.tenantOrThrow(op, slug);
      const grant = isUuid(input.consentGrantId) ? grants.get(input.consentGrantId) : undefined;
      if (!grant) throw new DbError("constraint", op, { code: "23503", constraint: "action_log_consent_grant_id_fkey" }, "No consent grant with that id.");
      if (grant.tenantId !== tenant.id || grant.class !== SITE_PHOTOS_CLASS) {
        throw refused(op, "The grant is not a site_photos grant of this tenant.");
      }
      check(!actions.has(input.id), op, "action_log_pkey", "23505");
      const record: ActionRecord & { class: typeof SITE_PHOTOS_ACTION_CLASS } = {
        id: input.id,
        tenantId: tenant.id,
        consentGrantId: input.consentGrantId,
        class: SITE_PHOTOS_ACTION_CLASS,
        action: input.action,
        target: input.target,
        // jsonb has no undefined: an absent payload is SQL null.
        payload: input.payload === undefined ? null : clone(input.payload),
        performedAt,
        notifiedAt: null,
      };
      actions.set(record.id, record);
      return actionRow(record);
    },

    async markNotified(slug, id, at) {
      const op = "sitePhotoActions.markNotified";
      if (!isInstantString(at)) throw new DbError("invalid_request", op, {}, "The notifiedAt field is not a valid time.");
      const tenant = ctx.tenantOrThrow(op, slug);
      const found = isUuid(id) ? actions.get(id) : undefined;
      if (!found || found.tenantId !== tenant.id || !isSitePhotos(found)) {
        throw new DbError("not_found", op, {}, "No site_photos action with that id for that tenant.");
      }
      if (found.notifiedAt !== null) return actionRow(found);
      const next = { ...found, notifiedAt: stamp(op, at) };
      actions.set(found.id, next);
      return actionRow(next);
    },

    async listBySlug(slug) {
      const tenant = ctx.tenantBySlug(slug);
      if (!tenant) return [];
      return [...actions.values()]
        .filter(isSitePhotos)
        .filter((a) => a.tenantId === tenant.id)
        .sort((a, b) => byText(a.performedAt, b.performedAt) || byText(a.id, b.id))
        .map(actionRow);
    },

    async listForOps(filter) {
      const op = "sitePhotoActions.listForOps";
      if (filter.unnotified !== true) throw new DbError("invalid_request", op, {}, "Only the unnotified list exists.");
      if (!isInstantString(filter.performedBefore)) throw new DbError("invalid_request", op, {}, "performedBefore is not a valid instant.");
      const before = new Date(filter.performedBefore).getTime();
      // Every class (W2), exactly the four O6 fields.
      return [...actions.values()]
        .filter((a) => a.notifiedAt === null && new Date(a.performedAt).getTime() < before)
        .sort((a, b) => byText(a.performedAt, b.performedAt) || byText(a.id, b.id))
        .map((a): ActionLogOpsRow => ({ id: a.id, slug: ctx.slugOf(a.tenantId), class: a.class, performedAt: a.performedAt }));
    },
  };

  function seedActionLog(op: string, row: FakeActionLogSeed): void {
    check(isUuid(row.id), op, "action_log_pkey", "22P02");
    check(isUuid(row.consentGrantId), op, "action_log_consent_grant_id_fkey", "22P02");
    // The enum: a value outside it is what Postgres refuses as 22P02.
    check((ACTION_LOG_CLASSES as readonly string[]).includes(row.class), op, "action_class", "22P02");
    check(!actions.has(row.id), op, "action_log_pkey", "23505");
    const tenant = ctx.tenantOrThrow(op, row.slug);
    actions.set(row.id, {
      id: row.id,
      tenantId: tenant.id,
      consentGrantId: row.consentGrantId,
      class: row.class,
      action: row.action,
      target: row.target ?? null,
      payload: row.payload === undefined ? null : clone(row.payload),
      performedAt: stamp(op, row.performedAt),
      notifiedAt: row.notifiedAt == null ? null : stamp(op, row.notifiedAt),
    });
  }

  return {
    photoRequests,
    sitePhotoGrants,
    ownerMedia,
    sitePhotoActions,
    seedActionLog,
    counts: () => ({ photoRequests: requests.size, sitePhotoGrants: grants.size, ownerMedia: media.size, sitePhotoActions: actions.size }),
    purgeBlockersOf: (tenantId) => {
      const any = (rows: Iterable<{ readonly tenantId: string }>) => [...rows].some((r) => r.tenantId === tenantId);
      const out: string[] = [];
      if (any(grants.values())) out.push("consent_grants");
      if (any(actions.values())) out.push("action_log");
      if (any(requests.values())) out.push("photo_requests");
      if (any(media.values())) out.push("owner_media");
      return out;
    },
  };
}
