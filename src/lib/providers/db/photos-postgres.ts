/**
 * The owner photo tables of the live adapter: `photo_requests`,
 * `consent_grants` of class `site_photos`, and `media` rows with licence
 * `owner_upload`. Migration 0012, ADR-0019 decisions 1, 3, 4 and 5. Built by
 * `postgresDb` with its own helpers, so the same logging, error mapping, row
 * parsing and paging apply.
 *
 * Tenant isolation: every method but `getByTokenSha256` takes the slug and
 * filters on that tenant, including writes addressed by a row id. Every read
 * of `media` filters on the licence and every read of `consent_grants` on the
 * class and method, so no other row can come back through these namespaces.
 *
 * Proven twice before live: request shapes in `photos-postgres.test.ts`,
 * and the real PostgREST and 0012 itself in `photos.pg.test.ts` on scratch
 * Postgres.
 */

import { z } from "zod";
import type { DbClient } from "./client";
import { DbError, type UpstreamError } from "./errors";
import { isInstantString, isUuid, PHOTO_REQUEST_MAX_PHOTOS, photoRequestTtlPasses, SHA256_HEX, stockActorProblem } from "./rules";
import {
  ACTION_LOG_CLASSES,
  PHOTO_LINK_METHOD,
  SITE_PHOTOS_ACTION_CLASS,
  SITE_PHOTOS_CLASS,
  type OwnerMediaInsert,
  type OwnerMediaOpsReads,
  type OwnerMediaReviewTable,
  type OwnerMediaRow,
  type OwnerMediaTable,
  type OwnerReviewAct,
  type OwnerReviewStatus,
  type OwnerUploadOpsRow,
  type PhotoRequestMint,
  type PhotoRequestRow,
  type PhotoRequestsTable,
  type ActionLogOpsRow,
  type SitePhotoActionRow,
  type SitePhotoActionsOpsReads,
  type SitePhotoActionsTable,
  type SitePhotoGrantRow,
  type SitePhotoGrantsTable,
} from "./types";

/** The adapter's result shape, as `postgres.ts` declares it. */
export interface PgResult {
  data: unknown;
  error: UpstreamError | null;
  status: number;
  count?: number | null;
}

/** What `postgresDb` lends the photo tables. */
export interface PgHelpers {
  readonly client: DbClient;
  run<T>(op: string, fn: () => Promise<T>): Promise<T>;
  exec(op: string, query: PromiseLike<PgResult>): Promise<PgResult>;
  rows<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<PgResult>): Promise<T[]>;
  one<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<PgResult>): Promise<T | null>;
  pageAll<T>(op: string, schema: z.ZodType<T>, build: (from: number, to: number) => PromiseLike<PgResult>): Promise<T[]>;
  tenantIdFor(op: string, slug: string): Promise<string>;
}

export const PHOTO_REQUESTS_TABLE = "photo_requests";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
const IdRow = z.object({ id: z.string() });
const Slug = z.object({ tenants: z.object({ slug: z.string() }) });

// ------------------------------------------------------------ row shapes

const REQUEST_COLS = "id, tenant_id, pack, account_id, created_at, expires_at, max_photos, completed_at, revoked_at, superseded_at, consent_grant_id";

const RequestRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  pack: z.string(),
  account_id: z.string(),
  created_at: Timestamp,
  expires_at: Timestamp,
  max_photos: z.number().int(),
  completed_at: Timestamp.nullable(),
  revoked_at: Timestamp.nullable(),
  superseded_at: Timestamp.nullable(),
  consent_grant_id: z.string().nullable(),
});

function toRequest(raw: z.infer<typeof RequestRaw>, slug: string): PhotoRequestRow {
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    pack: raw.pack,
    accountId: raw.account_id,
    createdAt: iso(raw.created_at),
    expiresAt: iso(raw.expires_at),
    maxPhotos: raw.max_photos,
    completedAt: isoOrNull(raw.completed_at),
    revokedAt: isoOrNull(raw.revoked_at),
    supersededAt: isoOrNull(raw.superseded_at),
    consentGrantId: raw.consent_grant_id,
  };
}

const GRANT_COLS = "id, tenant_id, class, method, granted_by, granted_at, evidence, revoked_at";

const GrantRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  class: z.literal(SITE_PHOTOS_CLASS),
  method: z.literal(PHOTO_LINK_METHOD),
  granted_by: z.string(),
  granted_at: Timestamp,
  evidence: z.string(),
  revoked_at: Timestamp.nullable(),
});

function toGrant(raw: z.infer<typeof GrantRaw>, slug: string): SitePhotoGrantRow {
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    class: raw.class,
    method: raw.method,
    grantedBy: raw.granted_by,
    grantedAt: iso(raw.granted_at),
    evidence: raw.evidence,
    revokedAt: isoOrNull(raw.revoked_at),
  };
}

const MEDIA_COLS =
  "id, tenant_id, slot, storage_path, alt_text, license, review_status, reviewed_at, reviewed_by, consent_grant_id, " +
  "photo_request_id, width, height, bytes, content_sha256, client_upload_id, created_at";

// Nullable in the schema; `media_owner_upload_record` makes each of these
// non-null on an owner row, so a null here is a malformed response.
const MediaRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  slot: z.string(),
  storage_path: z.string(),
  alt_text: z.string(),
  license: z.literal("owner_upload"),
  review_status: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  reviewed_at: Timestamp.nullable(),
  reviewed_by: z.string().nullable(),
  consent_grant_id: z.string(),
  photo_request_id: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  bytes: z.number().int(),
  content_sha256: z.string(),
  client_upload_id: z.string().nullable(),
  created_at: Timestamp,
});

function toMedia(raw: z.infer<typeof MediaRaw>, slug: string): OwnerMediaRow {
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    slot: raw.slot,
    storagePath: raw.storage_path,
    altText: raw.alt_text,
    license: raw.license,
    reviewStatus: raw.review_status,
    reviewedAt: isoOrNull(raw.reviewed_at),
    reviewedBy: raw.reviewed_by,
    consentGrantId: raw.consent_grant_id,
    photoRequestId: raw.photo_request_id,
    width: raw.width,
    height: raw.height,
    bytes: raw.bytes,
    contentSha256: raw.content_sha256,
    clientUploadId: raw.client_upload_id,
    createdAt: iso(raw.created_at),
  };
}

/** What `insertPending` writes. Licence, review status, `exif_stripped` and the provenance nulls are the method's. */
function ownerMediaColumns(tenantId: string, input: OwnerMediaInsert): Record<string, unknown> {
  return {
    id: input.id,
    tenant_id: tenantId,
    storage_path: input.storagePath,
    alt_text: input.altText,
    license: "owner_upload",
    attribution: null,
    slot: input.slot,
    photo_request_id: input.photoRequestId,
    exif_stripped: true,
    review_status: "pending",
    consent_grant_id: input.consentGrantId,
    width: input.width,
    height: input.height,
    bytes: input.bytes,
    content_sha256: input.contentSha256,
    client_upload_id: input.clientUploadId,
  };
}

/** Shape-level CHECKs of 0012 on a mint, refused before any request, so the supersede never runs for a row the insert would refuse. */
function mintProblem(input: PhotoRequestMint): { constraint: string; code: string } | null {
  if (!isUuid(input.id)) return { constraint: "photo_requests_pkey", code: "22P02" };
  if (!SHA256_HEX.test(input.tokenSha256)) return { constraint: "photo_requests_token_sha256_shape", code: "23514" };
  if (!Number.isInteger(input.maxPhotos) || input.maxPhotos < 1 || input.maxPhotos > PHOTO_REQUEST_MAX_PHOTOS) {
    return { constraint: "photo_requests_max_photos_range", code: "23514" };
  }
  if (Number.isNaN(new Date(input.createdAt).getTime()) || Number.isNaN(new Date(input.expiresAt).getTime())) {
    return { constraint: "photo_requests_ttl_cap", code: "22007" };
  }
  if (!photoRequestTtlPasses(input.createdAt, input.expiresAt)) return { constraint: "photo_requests_ttl_cap", code: "23514" };
  return null;
}

const OWNER_REVIEW_STATUSES: ReadonlySet<string> = new Set<OwnerReviewStatus>(["pending", "approved", "rejected", "withdrawn"]);

/** The ops row reads no storage path, digest or grant: the select names only what the row carries. */
const OPS_COLS = "id, slot, width, height, bytes, review_status, photo_request_id, created_at, tenants!inner(slug)";

const OpsRaw = z.object({
  id: z.string(),
  slot: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  bytes: z.number().int(),
  review_status: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  photo_request_id: z.string(),
  created_at: Timestamp,
  tenants: z.object({ slug: z.string() }),
});

const ACTION_COLS = "id, tenant_id, consent_grant_id, class, action, target, payload, performed_at, notified_at";

const ActionRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  consent_grant_id: z.string(),
  class: z.literal(SITE_PHOTOS_ACTION_CLASS),
  action: z.string(),
  target: z.string().nullable(),
  payload: z.unknown(),
  performed_at: Timestamp,
  notified_at: Timestamp.nullable(),
});

function toAction(raw: z.infer<typeof ActionRaw>, slug: string): SitePhotoActionRow {
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    consentGrantId: raw.consent_grant_id,
    class: raw.class,
    action: raw.action,
    target: raw.target,
    payload: raw.payload ?? null,
    performedAt: iso(raw.performed_at),
    notifiedAt: isoOrNull(raw.notified_at),
  };
}

/** The unnotified alert's columns (types.ts `ActionLogOpsRow`, INV-8 O6): never the payload, the action label or the target. */
const ACTION_OPS_COLS = "id, class, performed_at, tenants!inner(slug)";

// Every class the enum admits (W2). A value outside the list fails the parse
// as malformed_response: a new enum value breaks the read loudly instead of
// dropping its rows from the alert.
const ActionOpsRaw = z.object({
  id: z.string(),
  class: z.enum(ACTION_LOG_CLASSES),
  performed_at: Timestamp,
  tenants: z.object({ slug: z.string() }),
});

/** Any grant's tenant and class, for the action insert's own check. */
const AnyGrantRaw = z.object({ id: z.string(), tenant_id: z.string(), class: z.string() });

// ------------------------------------------------------------ the tables

export function postgresPhotoTables(h: PgHelpers): {
  photoRequests: PhotoRequestsTable;
  sitePhotoGrants: SitePhotoGrantsTable;
  ownerMedia: OwnerMediaTable & OwnerMediaReviewTable & OwnerMediaOpsReads;
  sitePhotoActions: SitePhotoActionsTable & SitePhotoActionsOpsReads;
} {
  const { client, run, exec, rows, one, pageAll, tenantIdFor } = h;

  async function requestById(op: string, tenantId: string, slug: string, id: string): Promise<PhotoRequestRow | null> {
    if (!isUuid(id)) return null;
    const raw = await one(op, RequestRaw, client.from(PHOTO_REQUESTS_TABLE).select(REQUEST_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle());
    return raw ? toRequest(raw, slug) : null;
  }

  function ownerMediaQuery(slug: string) {
    return client.from("media").select(`${MEDIA_COLS}, tenants!inner(slug)`).eq("tenants.slug", slug).eq("license", "owner_upload");
  }

  const MediaWithSlug = MediaRaw.merge(Slug);

  async function ownerBy(op: string, slug: string, column: string, value: string): Promise<OwnerMediaRow | null> {
    const raw = await one(op, MediaWithSlug, ownerMediaQuery(slug).eq(column, value).maybeSingle());
    return raw ? toMedia(raw, slug) : null;
  }

  async function ownerByClientUpload(op: string, slug: string, requestId: string, clientUploadId: string): Promise<OwnerMediaRow | null> {
    const raw = await one(
      op,
      MediaWithSlug,
      ownerMediaQuery(slug).eq("photo_request_id", requestId).eq("client_upload_id", clientUploadId).maybeSingle(),
    );
    return raw ? toMedia(raw, slug) : null;
  }

  const photoRequests: PhotoRequestsTable = {
    mint: (slug, input) =>
      run("photoRequests.mint", async () => {
        const op = "photoRequests.mint";
        const problem = mintProblem(input);
        if (problem) throw new DbError("constraint", op, { code: problem.code, constraint: problem.code === "22P02" ? null : problem.constraint });
        const tenantId = await tenantIdFor(op, slug);
        // Two requests, not one transaction: PostgREST cannot do both. The
        // newer-link rule is 0012's partial unique index, so a concurrent
        // second mint fails on the insert (`conflict`) rather than leaving two
        // open links; a failed insert leaves the tenant with no open link,
        // which the operator's next mint repairs.
        const superseded = await rows(
          op,
          IdRow,
          client
            .from(PHOTO_REQUESTS_TABLE)
            .update({ superseded_at: input.createdAt })
            .eq("tenant_id", tenantId)
            .is("completed_at", null)
            .is("revoked_at", null)
            .is("superseded_at", null)
            .select("id"),
        );
        const inserted = await rows(
          op,
          RequestRaw,
          client
            .from(PHOTO_REQUESTS_TABLE)
            .insert({
              id: input.id,
              tenant_id: tenantId,
              pack: input.pack,
              token_sha256: input.tokenSha256,
              account_id: input.accountId,
              created_at: input.createdAt,
              expires_at: input.expiresAt,
              max_photos: input.maxPhotos,
            })
            .select(REQUEST_COLS),
        );
        const row = inserted[0];
        if (!row) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return { request: toRequest(row, slug), superseded: superseded.length };
      }),

    getByTokenSha256: (tokenSha256) =>
      run("photoRequests.getByTokenSha256", async () => {
        if (!SHA256_HEX.test(tokenSha256)) return null;
        const raw = await one(
          "photoRequests.getByTokenSha256",
          RequestRaw.merge(Slug),
          client.from(PHOTO_REQUESTS_TABLE).select(`${REQUEST_COLS}, tenants!inner(slug)`).eq("token_sha256", tokenSha256).maybeSingle(),
        );
        return raw ? toRequest(raw, raw.tenants.slug) : null;
      }),

    attachGrant: (slug, requestId, grantId) =>
      run("photoRequests.attachGrant", async () => {
        const op = "photoRequests.attachGrant";
        const tenantId = await tenantIdFor(op, slug);
        if (!isUuid(requestId)) throw new DbError("not_found", op, {}, "No photo link with that id for that tenant.");
        // 0012's guard refuses a grant that is missing, another tenant's,
        // another class or method, revoked, or not naming this link (P0001,
        // `refused`). A malformed id is the same refusal, unsent.
        if (!isUuid(grantId)) throw new DbError("refused", op, { code: "P0001" }, "The grant is not a live site_photos photo_link grant of this tenant naming this link.");
        const updated = await rows(
          op,
          RequestRaw,
          client.from(PHOTO_REQUESTS_TABLE).update({ consent_grant_id: grantId }).eq("id", requestId).eq("tenant_id", tenantId).select(REQUEST_COLS),
        );
        if (!updated[0]) throw new DbError("not_found", op, {}, "No photo link with that id for that tenant.");
        return toRequest(updated[0], slug);
      }),

    markDone: (slug, requestId, at) =>
      run("photoRequests.markDone", async () => {
        const op = "photoRequests.markDone";
        const tenantId = await tenantIdFor(op, slug);
        if (!isUuid(requestId)) throw new DbError("not_found", op, {}, "No photo link with that id for that tenant.");
        const updated = await rows(
          op,
          RequestRaw,
          client
            .from(PHOTO_REQUESTS_TABLE)
            .update({ completed_at: at })
            .eq("id", requestId)
            .eq("tenant_id", tenantId)
            .is("completed_at", null)
            .select(REQUEST_COLS),
        );
        if (updated[0]) return toRequest(updated[0], slug);
        // Set once: an already done link comes back unchanged.
        const current = await requestById(op, tenantId, slug, requestId);
        if (!current) throw new DbError("not_found", op, {}, "No photo link with that id for that tenant.");
        return current;
      }),

    revokeOpen: (slug, at) =>
      run("photoRequests.revokeOpen", async () => {
        const op = "photoRequests.revokeOpen";
        const tenantId = await tenantIdFor(op, slug);
        const revoked = await rows(
          op,
          IdRow,
          client
            .from(PHOTO_REQUESTS_TABLE)
            .update({ revoked_at: at })
            .eq("tenant_id", tenantId)
            .is("completed_at", null)
            .is("revoked_at", null)
            .is("superseded_at", null)
            .select("id"),
        );
        return { revoked: revoked.length };
      }),
  };

  const sitePhotoGrants: SitePhotoGrantsTable = {
    insert: (slug, input) =>
      run("sitePhotoGrants.insert", async () => {
        const op = "sitePhotoGrants.insert";
        if (!isUuid(input.id)) throw new DbError("constraint", op, { code: "22P02" });
        const tenantId = await tenantIdFor(op, slug);
        // A plain insert, never an upsert: the ledger is append only (0001's
        // trigger refuses an UPDATE), and a repeated id is a `conflict`.
        const inserted = await rows(
          op,
          GrantRaw,
          client
            .from("consent_grants")
            .insert({
              id: input.id,
              tenant_id: tenantId,
              class: SITE_PHOTOS_CLASS,
              method: PHOTO_LINK_METHOD,
              granted_by: input.grantedBy,
              granted_at: input.grantedAt,
              evidence: input.evidence,
            })
            .select(GRANT_COLS),
        );
        if (!inserted[0]) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toGrant(inserted[0], slug);
      }),

    getById: (slug, id) =>
      run("sitePhotoGrants.getById", async () => {
        if (!isUuid(id)) return null;
        const raw = await one(
          "sitePhotoGrants.getById",
          GrantRaw.merge(Slug),
          client
            .from("consent_grants")
            .select(`${GRANT_COLS}, tenants!inner(slug)`)
            .eq("tenants.slug", slug)
            .eq("id", id)
            .eq("class", SITE_PHOTOS_CLASS)
            .eq("method", PHOTO_LINK_METHOD)
            .maybeSingle(),
        );
        return raw ? toGrant(raw, slug) : null;
      }),
  };

  /**
   * One review move, the stock pattern (`moveStockPhoto`): an update filtered
   * on `pending`, so a row in any other status matches nothing and 0012's
   * guard is never asked to make a move it forbids. Zero rows is `not_found`,
   * the row unchanged when it is already `to`, else `conflict`. A P0001 from
   * the guard (a concurrent withdraw between the filter and the row lock) is
   * the same fact, a status that is not pending, and leaves as `conflict`.
   */
  async function moveOwner(op: string, slug: string, id: string, to: "approved" | "rejected", act: OwnerReviewAct): Promise<OwnerMediaRow> {
    const problem = stockActorProblem({ reviewedBy: act.reviewedBy, reviewedAt: act.at });
    if (problem) throw new DbError("invalid_request", op, {}, `The ${problem} field is blank or not a valid time.`);
    const tenantId = await tenantIdFor(op, slug);
    if (!isUuid(id)) throw new DbError("not_found", op, {}, "No owner photo with that id for that tenant.");
    let updated: z.infer<typeof MediaRaw>[];
    try {
      updated = await rows(
        op,
        MediaRaw,
        client
          .from("media")
          .update({ review_status: to, reviewed_at: act.at, reviewed_by: act.reviewedBy })
          .eq("id", id)
          .eq("tenant_id", tenantId)
          .eq("license", "owner_upload")
          .eq("review_status", "pending")
          .select(MEDIA_COLS),
      );
    } catch (error) {
      if (error instanceof DbError && error.code === "P0001") {
        throw new DbError("conflict", op, { code: error.code, status: error.status }, "The owner photo is not pending.");
      }
      throw error;
    }
    if (updated[0]) return toMedia(updated[0], slug);
    const current = await ownerBy(op, slug, "id", id);
    if (!current) throw new DbError("not_found", op, {}, "No owner photo with that id for that tenant.");
    if (current.reviewStatus === to) return current;
    throw new DbError("conflict", op, {}, "The owner photo is not pending.");
  }

  async function actionById(op: string, slug: string, id: string): Promise<SitePhotoActionRow | null> {
    const raw = await one(
      op,
      ActionRaw.merge(Slug),
      client
        .from("action_log")
        .select(`${ACTION_COLS}, tenants!inner(slug)`)
        .eq("tenants.slug", slug)
        .eq("id", id)
        .eq("class", SITE_PHOTOS_ACTION_CLASS)
        .maybeSingle(),
    );
    return raw ? toAction(raw, slug) : null;
  }

  const ownerMedia: OwnerMediaTable & OwnerMediaReviewTable & OwnerMediaOpsReads = {
    insertPending: (slug, input) =>
      run("ownerMedia.insertPending", async () => {
        const op = "ownerMedia.insertPending";
        const tenantId = await tenantIdFor(op, slug);
        if (SHA256_HEX.test(input.contentSha256)) {
          const existing = await ownerBy(op, slug, "content_sha256", input.contentSha256);
          if (existing) return { inserted: false, media: existing };
        }
        if (input.clientUploadId !== null && isUuid(input.photoRequestId)) {
          const existing = await ownerByClientUpload(op, slug, input.photoRequestId, input.clientUploadId);
          if (existing) return { inserted: false, media: existing };
        }
        /** This call's own row, when an earlier attempt of it landed. */
        const ours = async () => (isUuid(input.id) ? ownerBy(op, slug, "id", input.id) : null);
        try {
          // Keyed on the caller's id with ignore-duplicates, so the client may
          // retry the POST; a retry whose first attempt landed finds its own
          // row by id below and reports it as inserted.
          const inserted = await rows(
            op,
            MediaRaw,
            client.from("media").upsert(ownerMediaColumns(tenantId, input), { onConflict: "id", ignoreDuplicates: true }).select(MEDIA_COLS),
          );
          if (inserted[0]) return { inserted: true, media: toMedia(inserted[0], slug) };
        } catch (error) {
          if (!(error instanceof DbError)) throw error;
          if (error.kind === "conflict" && error.constraint === "media_owner_content_per_tenant") {
            const settled = await ownerBy(op, slug, "content_sha256", input.contentSha256);
            if (settled) return { inserted: false, media: settled };
          }
          if (error.kind === "conflict" && error.constraint === "media_client_upload_per_request" && input.clientUploadId !== null) {
            const settled = await ownerByClientUpload(op, slug, input.photoRequestId, input.clientUploadId);
            if (settled) return { inserted: false, media: settled };
          }
          // The guard trigger runs before ON CONFLICT: a retry of an insert
          // that landed at a cap is refused though the row is ours.
          if (error.kind === "refused") {
            const mine = await ours();
            if (mine) return { inserted: true, media: mine };
          }
          throw error;
        }
        const mine = await ours();
        if (mine) return { inserted: true, media: mine };
        throw new DbError("conflict", op, {}, "The id is taken by a row that is not this tenant's owner photo.");
      }),

    findByContentSha256: (slug, contentSha256) =>
      run("ownerMedia.findByContentSha256", async () =>
        SHA256_HEX.test(contentSha256) ? ownerBy("ownerMedia.findByContentSha256", slug, "content_sha256", contentSha256) : null,
      ),

    getById: (slug, id) => run("ownerMedia.getById", async () => (isUuid(id) ? ownerBy("ownerMedia.getById", slug, "id", id) : null)),

    markWithdrawn: (slug, id, act) =>
      run("ownerMedia.markWithdrawn", async () => {
        const op = "ownerMedia.markWithdrawn";
        const problem = stockActorProblem({ withdrawnBy: act.withdrawnBy, withdrawnAt: act.at });
        if (problem) throw new DbError("invalid_request", op, {}, `The ${problem} field is blank or not a valid time.`);
        const tenantId = await tenantIdFor(op, slug);
        if (!isUuid(id)) throw new DbError("not_found", op, {}, "No owner photo with that id for that tenant.");
        const updated = await rows(
          op,
          MediaRaw,
          client
            .from("media")
            .update({ review_status: "withdrawn", reviewed_at: act.at, reviewed_by: act.withdrawnBy })
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .eq("license", "owner_upload")
            .neq("review_status", "withdrawn")
            .select(MEDIA_COLS),
        );
        if (updated[0]) return toMedia(updated[0], slug);
        const current = await ownerBy(op, slug, "id", id);
        if (!current) throw new DbError("not_found", op, {}, "No owner photo with that id for that tenant.");
        return current;
      }),

    listByRequest: (slug, requestId) =>
      run("ownerMedia.listByRequest", async () => {
        if (!isUuid(requestId)) return [];
        const raws = await pageAll("ownerMedia.listByRequest", MediaWithSlug, (from, to) =>
          ownerMediaQuery(slug).eq("photo_request_id", requestId).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return raws.map((raw) => toMedia(raw, slug));
      }),

    countLive: (slug) =>
      run("ownerMedia.countLive", async () => {
        const op = "ownerMedia.countLive";
        const result = await exec(
          op,
          client
            .from("media")
            .select("id, tenants!inner(slug)", { count: "exact", head: true })
            .eq("tenants.slug", slug)
            .eq("license", "owner_upload")
            .in("review_status", ["pending", "approved"]),
        );
        if (typeof result.count !== "number") throw new DbError("malformed_response", op, {}, "No count in the response.");
        return result.count;
      }),

    approve: (slug, id, act) => run("ownerMedia.approve", () => moveOwner("ownerMedia.approve", slug, id, "approved", act)),

    reject: (slug, id, act) => run("ownerMedia.reject", () => moveOwner("ownerMedia.reject", slug, id, "rejected", act)),

    listByStatus: (slug, status) =>
      run("ownerMedia.listByStatus", async () => {
        const op = "ownerMedia.listByStatus";
        if (!OWNER_REVIEW_STATUSES.has(status)) throw new DbError("invalid_request", op, {}, "Unknown review status.");
        const raws = await pageAll(op, MediaWithSlug, (from, to) =>
          ownerMediaQuery(slug).eq("review_status", status).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return raws.map((raw) => toMedia(raw, slug));
      }),

    listForOps: ({ reviewStatus }) =>
      run("ownerMedia.listForOps", async () => {
        const op = "ownerMedia.listForOps";
        if (!OWNER_REVIEW_STATUSES.has(reviewStatus)) throw new DbError("invalid_request", op, {}, "Unknown review status.");
        const raws = await pageAll(op, OpsRaw, (from, to) =>
          client
            .from("media")
            .select(OPS_COLS)
            .eq("license", "owner_upload")
            .eq("review_status", reviewStatus)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        // By slug, then oldest first: a stable sort over the page order.
        return raws
          .map(
            (raw): OwnerUploadOpsRow => ({
              slug: raw.tenants.slug,
              mediaId: raw.id,
              slot: raw.slot,
              width: raw.width,
              height: raw.height,
              bytes: raw.bytes,
              reviewStatus: raw.review_status,
              photoRequestId: raw.photo_request_id,
              createdAt: iso(raw.created_at),
            }),
          )
          .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
      }),
  };

  const sitePhotoActions: SitePhotoActionsTable & SitePhotoActionsOpsReads = {
    insert: (slug, input) =>
      run("sitePhotoActions.insert", async () => {
        const op = "sitePhotoActions.insert";
        if (!isUuid(input.id)) throw new DbError("constraint", op, { code: "22P02" });
        if (!isInstantString(input.performedAt)) throw new DbError("constraint", op, { code: "22007" }, "Not a timestamp.");
        const tenantId = await tenantIdFor(op, slug);
        // 0001's foreign key names a grant; it does not say whose or which
        // class. The provider does (the INV-1 amendment's action_log duty):
        // the grant must be a site_photos grant of this tenant.
        const grant = isUuid(input.consentGrantId)
          ? await one(op, AnyGrantRaw, client.from("consent_grants").select("id, tenant_id, class").eq("id", input.consentGrantId).maybeSingle())
          : null;
        if (!grant) {
          throw new DbError("constraint", op, { code: "23503", constraint: "action_log_consent_grant_id_fkey" }, "No consent grant with that id.");
        }
        if (grant.tenant_id !== tenantId || grant.class !== SITE_PHOTOS_CLASS) {
          throw new DbError("refused", op, { code: "P0001" }, "The grant is not a site_photos grant of this tenant.");
        }
        // A plain insert, never an upsert: action_log is append only (0001's
        // trigger refuses an UPDATE), and a repeated id is a `conflict`.
        const inserted = await rows(
          op,
          ActionRaw,
          client
            .from("action_log")
            .insert({
              id: input.id,
              tenant_id: tenantId,
              consent_grant_id: input.consentGrantId,
              class: SITE_PHOTOS_ACTION_CLASS,
              action: input.action,
              target: input.target,
              payload: input.payload ?? null,
              performed_at: input.performedAt,
            })
            .select(ACTION_COLS),
        );
        if (!inserted[0]) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toAction(inserted[0], slug);
      }),

    markNotified: (slug, id, at) =>
      run("sitePhotoActions.markNotified", async () => {
        const op = "sitePhotoActions.markNotified";
        if (!isInstantString(at)) throw new DbError("invalid_request", op, {}, "The notifiedAt field is not a valid time.");
        const tenantId = await tenantIdFor(op, slug);
        if (!isUuid(id)) throw new DbError("not_found", op, {}, "No site_photos action with that id for that tenant.");
        try {
          const updated = await rows(
            op,
            ActionRaw,
            client
              .from("action_log")
              .update({ notified_at: at })
              .eq("id", id)
              .eq("tenant_id", tenantId)
              .eq("class", SITE_PHOTOS_ACTION_CLASS)
              .is("notified_at", null)
              .select(ACTION_COLS),
          );
          if (updated[0]) return toAction(updated[0], slug);
        } catch (error) {
          // 0001's guard: a concurrent stamp landed between the filter and
          // the row lock. Set once; the re-read below returns it.
          if (!(error instanceof DbError && error.code === "P0001")) throw error;
        }
        const current = await actionById(op, slug, id);
        if (!current) throw new DbError("not_found", op, {}, "No site_photos action with that id for that tenant.");
        return current;
      }),

    listBySlug: (slug) =>
      run("sitePhotoActions.listBySlug", async () => {
        const raws = await pageAll("sitePhotoActions.listBySlug", ActionRaw.merge(Slug), (from, to) =>
          client
            .from("action_log")
            .select(`${ACTION_COLS}, tenants!inner(slug)`)
            .eq("tenants.slug", slug)
            .eq("class", SITE_PHOTOS_ACTION_CLASS)
            .order("performed_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map((raw) => toAction(raw, slug));
      }),

    listForOps: (filter) =>
      run("sitePhotoActions.listForOps", async () => {
        const op = "sitePhotoActions.listForOps";
        if (filter.unnotified !== true) throw new DbError("invalid_request", op, {}, "Only the unnotified list exists.");
        if (!isInstantString(filter.performedBefore)) throw new DbError("invalid_request", op, {}, "performedBefore is not a valid instant.");
        const before = new Date(filter.performedBefore).toISOString();
        // Three columns and the slug, nothing else (INV-8 O6): no payload, no
        // action label, no target, no grant, no tenant id. Every class, with
        // no class filter (INV-28 wave 3 condition W2): INV-2 covers every
        // action_log row. Read only.
        const raws = await pageAll(op, ActionOpsRaw, (from, to) =>
          client
            .from("action_log")
            .select(ACTION_OPS_COLS)
            .is("notified_at", null)
            .lt("performed_at", before)
            .order("performed_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map((raw): ActionLogOpsRow => ({ id: raw.id, slug: raw.tenants.slug, class: raw.class, performedAt: iso(raw.performed_at) }));
      }),
  };

  return { photoRequests, sitePhotoGrants, ownerMedia, sitePhotoActions };
}
