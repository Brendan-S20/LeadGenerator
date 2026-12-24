import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";

/**
 * Issue #69: the durable record of a call to Google that may have posted a
 * reply (`review_reply_attempts`, migration 0090, NOT APPLIED). Written just
 * before the call, removed once we know the call was not made, Google refused
 * it, or the post is recorded. While one is open, Google may show our words.
 *
 * It has no foreign key to the review or the reply: a disconnect and the cache
 * purge delete those rows, and the open attempt must outlive them. It holds a
 * hash of the approved words, never the words, the review or the reviewer
 * (INV-6).
 *
 * With the table missing nothing is open, and `open` throws, so no reply is
 * ever sent to Google without its record.
 */

export interface ReplyAttempt {
  readonly reviewId: string;
  readonly tenantSlug: string;
  readonly connectionId: string;
  readonly textHash: string;
  readonly attemptedAt: string;
}

export interface ReplyAttemptStore {
  /** Records a try. False, and the earlier record kept with its time, when one is already open for the review. */
  open(attempt: ReplyAttempt): Promise<boolean>;
  get(tenantSlug: string, reviewId: string): Promise<ReplyAttempt | null>;
  close(tenantSlug: string, reviewId: string): Promise<void>;
  list(tenantSlug: string): Promise<ReplyAttempt[]>;
  /** Every tenant with an open attempt, whatever its plan is now. */
  tenants(): Promise<string[]>;
}

export function memoryReplyAttemptStore(): ReplyAttemptStore {
  const open = new Map<string, ReplyAttempt>();
  return {
    async open(attempt) {
      if (open.has(attempt.reviewId)) return false;
      open.set(attempt.reviewId, attempt);
      return true;
    },
    async get(slug, reviewId) {
      const found = open.get(reviewId);
      return found?.tenantSlug === slug ? found : null;
    },
    async close(slug, reviewId) {
      if (open.get(reviewId)?.tenantSlug === slug) open.delete(reviewId);
    },
    async list(slug) {
      return [...open.values()].filter((a) => a.tenantSlug === slug);
    },
    async tenants() {
      return [...new Set([...open.values()].map((a) => a.tenantSlug))];
    },
  };
}

export const REPLY_ATTEMPTS_TABLE = "review_reply_attempts";

const COLS = "review_id, connection_id, text_hash, attempted_at";
const RawAttempt = z.object({
  review_id: z.string(),
  connection_id: z.string(),
  text_hash: z.string(),
  attempted_at: z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp"),
});
const Slug = z.object({ slug: z.string() });
const RawTenant = z.object({ tenants: z.union([Slug, z.array(Slug).min(1)]) });

/** Postgres says 42P01, PostgREST PGRST205, when 0090 is not applied. */
const tableMissing = (error: unknown) => error instanceof DbError && (error.code === "42P01" || error.code === "PGRST205");

export function postgresReplyAttemptStore(h: PgHelpers): ReplyAttemptStore {
  const { client, run, exec, rows, pageAll, tenantIdFor } = h;
  const toAttempt = (raw: z.infer<typeof RawAttempt>, tenantSlug: string): ReplyAttempt => ({
    reviewId: raw.review_id,
    tenantSlug,
    connectionId: raw.connection_id,
    textHash: raw.text_hash,
    attemptedAt: new Date(raw.attempted_at).toISOString(),
  });
  /** A read that finds no table finds no attempt: none can have been written. Every other failure throws. */
  async function read<T>(op: string, none: T, fn: () => Promise<T>): Promise<T> {
    try {
      return await run(op, fn);
    } catch (error) {
      if (tableMissing(error)) return none;
      throw error;
    }
  }
  async function of(op: string, slug: string, reviewId?: string): Promise<ReplyAttempt[]> {
    let tenantId: string;
    try {
      tenantId = await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return [];
      throw error;
    }
    const raws = await pageAll(op, RawAttempt, (from, to) => {
      const query = client.from(REPLY_ATTEMPTS_TABLE).select(COLS).eq("tenant_id", tenantId);
      return (reviewId === undefined ? query : query.eq("review_id", reviewId)).order("review_id", { ascending: true }).range(from, to);
    });
    return raws.map((r) => toAttempt(r, slug));
  }

  return {
    open: (a) =>
      run("replyAttempts.open", async () => {
        const op = "replyAttempts.open";
        const tenantId = await tenantIdFor(op, a.tenantSlug);
        const row = { review_id: a.reviewId, tenant_id: tenantId, connection_id: a.connectionId, text_hash: a.textHash, attempted_at: a.attemptedAt };
        const query = client.from(REPLY_ATTEMPTS_TABLE).upsert(row, { onConflict: "review_id", ignoreDuplicates: true }).select("review_id");
        return (await rows(op, z.object({ review_id: z.string() }), query)).length > 0;
      }),
    get: (slug, reviewId) => read("replyAttempts.get", null, async () => (await of("replyAttempts.get", slug, reviewId))[0] ?? null),
    close: (slug, reviewId) =>
      run("replyAttempts.close", async () => {
        const op = "replyAttempts.close";
        const tenantId = await tenantIdFor(op, slug);
        await exec(op, client.from(REPLY_ATTEMPTS_TABLE).delete().eq("tenant_id", tenantId).eq("review_id", reviewId));
      }),
    list: (slug) => read("replyAttempts.list", [], () => of("replyAttempts.list", slug)),
    tenants: () =>
      read("replyAttempts.tenants", [], async () => {
        const raws = await pageAll("replyAttempts.tenants", RawTenant, (from, to) =>
          client.from(REPLY_ATTEMPTS_TABLE).select("tenants!inner(slug)").order("review_id", { ascending: true }).range(from, to),
        );
        return [...new Set(raws.map((r) => (Array.isArray(r.tenants) ? r.tenants[0]!.slug : r.tenants.slug)))];
      }),
  };
}
