import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import { postgresReplyAttemptStore } from "./attempts";
import type { ReviewRepliesStore, ReviewReplyRow } from "./store";

/**
 * The review reply store over `review_replies` (issue #69): 0001's table plus
 * migration 0053's approval columns. Built from the shared adapter's helpers
 * (`pgHelpersOf`), as `postgresGbpStore` is. 0053 is NOT APPLIED: until it is,
 * every request here fails on a missing column, and no entry point reaches this
 * store while `REVIEW_REPLIES_LIVE` is false.
 *
 * Service role only: 0053 drops the tenant policy and revokes the client
 * grants. Every read and update filters on the tenant resolved from the
 * caller's slug. The reviewer's name and the review text are never columns
 * here (INV-6): `columns` lists everything that is written.
 *
 * `swap` is one conditional UPDATE ... RETURNING, filtered on the expected
 * status, `updated_at` and approved text hash, like the memory store's: of two
 * writers holding the same version, one gets the row back. The reply text is
 * never a filter, so it stays out of request URLs.
 */

export const REVIEW_REPLIES_TABLE = "review_replies";

const COLS = "review_id, connection_id, draft, status, draft_source, owner_edited, approved_by, approved_at, approved_text_hash, published_at, action_log_id, created_at, updated_at";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
/** PostgREST answers `+00:00`; the rest of the feature writes and compares `toISOString()`. */
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));

const RawReply = z.object({
  review_id: z.string(),
  connection_id: z.string(),
  draft: z.string(),
  status: z.enum(["drafted", "approved", "published", "rejected"]),
  draft_source: z.enum(["template", "model"]),
  owner_edited: z.boolean(),
  approved_by: z.string().nullable(),
  approved_at: Timestamp.nullable(),
  approved_text_hash: z.string().nullable(),
  published_at: Timestamp.nullable(),
  action_log_id: z.string().nullable(),
  created_at: Timestamp,
  updated_at: Timestamp,
});

function toRow(raw: z.infer<typeof RawReply>, tenantSlug: string): ReviewReplyRow {
  return {
    reviewId: raw.review_id,
    tenantSlug,
    connectionId: raw.connection_id,
    status: raw.status,
    text: raw.draft,
    source: raw.draft_source,
    ownerEdited: raw.owner_edited,
    approvedBy: raw.approved_by,
    approvedAt: isoOrNull(raw.approved_at),
    approvedTextHash: raw.approved_text_hash,
    publishedAt: isoOrNull(raw.published_at),
    actionLogId: raw.action_log_id,
    createdAt: iso(raw.created_at),
    updatedAt: iso(raw.updated_at),
  };
}

/** Every column but the two that identify the row (`review_id`, `tenant_id`). */
function columns(row: ReviewReplyRow) {
  return {
    connection_id: row.connectionId,
    draft: row.text,
    status: row.status,
    draft_source: row.source,
    owner_edited: row.ownerEdited,
    approved_by: row.approvedBy,
    approved_at: row.approvedAt,
    approved_text_hash: row.approvedTextHash,
    published_at: row.publishedAt,
    action_log_id: row.actionLogId,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function postgresReviewRepliesStore(h: PgHelpers): ReviewRepliesStore {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  return {
    attempts: postgresReplyAttemptStore(h),

    insertIfAbsent: (row) =>
      run("reviewReplies.insertIfAbsent", async () => {
        const op = "reviewReplies.insertIfAbsent";
        const tenantId = await tenantIdFor(op, row.tenantSlug);
        // ON CONFLICT (review_id) DO NOTHING: an existing reply is never overwritten, and only an inserted row comes back.
        const inserted = await rows(
          op,
          z.object({ review_id: z.string() }),
          client
            .from(REVIEW_REPLIES_TABLE)
            .upsert({ review_id: row.reviewId, tenant_id: tenantId, ...columns(row) }, { onConflict: "review_id", ignoreDuplicates: true })
            .select("review_id"),
        );
        return inserted.length > 0;
      }),

    get: (tenantSlug, reviewId) =>
      run("reviewReplies.get", async () => {
        const op = "reviewReplies.get";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return null;
        const raw = await one(op, RawReply, client.from(REVIEW_REPLIES_TABLE).select(COLS).eq("tenant_id", tenantId).eq("review_id", reviewId).maybeSingle());
        return raw ? toRow(raw, tenantSlug) : null;
      }),

    swap: (expected, next) =>
      run("reviewReplies.swap", async () => {
        const op = "reviewReplies.swap";
        const tenantId = await tenantIdFor(op, expected.tenantSlug);
        const query = client
          .from(REVIEW_REPLIES_TABLE)
          .update(columns(next))
          .eq("tenant_id", tenantId)
          .eq("review_id", expected.reviewId)
          .eq("status", expected.status)
          .eq("updated_at", expected.updatedAt);
        const versioned = expected.approvedTextHash === null ? query.is("approved_text_hash", null) : query.eq("approved_text_hash", expected.approvedTextHash);
        const updated = await rows(op, z.object({ review_id: z.string() }), versioned.select("review_id"));
        return updated.length > 0;
      }),

    list: (tenantSlug) =>
      run("reviewReplies.list", async () => {
        const op = "reviewReplies.list";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawReply, (from, to) =>
          client
            .from(REVIEW_REPLIES_TABLE)
            .select(COLS)
            .eq("tenant_id", tenantId)
            .order("created_at", { ascending: true })
            .order("review_id", { ascending: true })
            .range(from, to),
        );
        return raws.map((r) => toRow(r, tenantSlug));
      }),
  };
}
