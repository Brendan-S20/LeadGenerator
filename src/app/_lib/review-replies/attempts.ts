import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";

/**
 * Issue #69: the durable record of a call to Google that may have posted a
 * reply (`review_reply_attempts`, migration 0090, NOT APPLIED). Written just
 * before the call, removed once we know the call was not made, Google refused
 * it, or the post is logged and its notice queued. While one is open, Google
 * may show our words. Keyed by tenant and review.
 *
 * It has no foreign key to the review or the reply: a disconnect and the cache
 * purge delete those rows, and the open attempt must outlive them. It holds a
 * hash of the approved words, never the words, the review or the reviewer
 * (INV-6).
 *
 * With the table missing nothing is open, and `open` throws, so no reply is
 * ever sent to Google without its record.
 *
 * A row is kept at most `ATTEMPT_RETENTION_DAYS` (`./attempt-retention.ts`).
 */

export interface ReplyAttempt {
  readonly reviewId: string;
  readonly tenantSlug: string;
  readonly connectionId: string;
  /** The reply consent in force at the send. */
  readonly grantId: string;
  readonly textHash: string;
  /** The first send of these words: the 48-hour notice clock runs from here. */
  readonly attemptedAt: string;
  /** The latest send of them. */
  readonly sentAt: string;
  /** Set when Google accepted the write: nothing more needs reading there. */
  readonly confirmedAt?: string | null;
}

export interface ReplyAttemptStore {
  /** Records a try. False, and the earlier record kept with its time, when one is already open for the review. */
  open(attempt: ReplyAttempt): Promise<boolean>;
  get(tenantSlug: string, reviewId: string): Promise<ReplyAttempt | null>;
  close(tenantSlug: string, reviewId: string): Promise<void>;
  mark(tenantSlug: string, reviewId: string, patch: { readonly sentAt?: string; readonly confirmedAt?: string }): Promise<void>;
  /** Takes the attempt for one settler until `until`. False when another holds it, or it is gone. */
  claim(tenantSlug: string, reviewId: string, now: Date, until: Date): Promise<boolean>;
  release(tenantSlug: string, reviewId: string): Promise<void>;
  list(tenantSlug: string): Promise<ReplyAttempt[]>;
  /** Every tenant with an open attempt, whatever its plan is now. */
  tenants(): Promise<string[]>;
}

export function memoryReplyAttemptStore(): ReplyAttemptStore {
  const open = new Map<string, ReplyAttempt>();
  const held = new Map<string, number>();
  const key = (slug: string, reviewId: string) => `${slug}\u0000${reviewId}`;
  return {
    async open(attempt) {
      const k = key(attempt.tenantSlug, attempt.reviewId);
      if (open.has(k)) return false;
      open.set(k, attempt);
      return true;
    },
    async get(slug, reviewId) {
      return open.get(key(slug, reviewId)) ?? null;
    },
    async close(slug, reviewId) {
      open.delete(key(slug, reviewId));
      held.delete(key(slug, reviewId));
    },
    async mark(slug, reviewId, patch) {
      const found = open.get(key(slug, reviewId));
      if (found) open.set(key(slug, reviewId), { ...found, ...patch });
    },
    async claim(slug, reviewId, now, until) {
      const k = key(slug, reviewId);
      if (!open.has(k) || (held.get(k) ?? 0) > now.getTime()) return false;
      held.set(k, until.getTime());
      return true;
    },
    async release(slug, reviewId) {
      held.delete(key(slug, reviewId));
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

const COLS = "review_id, connection_id, consent_grant_id, text_hash, attempted_at, sent_at, confirmed_at";
const stamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const RawAttempt = z.object({
  review_id: z.string(),
  connection_id: z.string(),
  consent_grant_id: z.string(),
  text_hash: z.string(),
  attempted_at: stamp,
  sent_at: stamp,
  confirmed_at: stamp.nullable(),
});
const Slug = z.object({ slug: z.string() });
const RawTenant = z.object({ tenants: z.union([Slug, z.array(Slug).min(1)]) });

/** Postgres says 42P01, PostgREST PGRST205, when 0090 is not applied. */
const tableMissing = (error: unknown) => error instanceof DbError && (error.code === "42P01" || error.code === "PGRST205");

/**
 * PostgREST 12 answers an embedded read of a missing table with PGRST200 (no
 * relationship), which a broken relationship also gets. Only a plain read can
 * tell them apart.
 */
const noRelationship = (error: unknown) => error instanceof DbError && error.code === "PGRST200";

export function postgresReplyAttemptStore(h: PgHelpers): ReplyAttemptStore {
  const { client, run, exec, rows, pageAll, tenantIdFor } = h;
  const toAttempt = (raw: z.infer<typeof RawAttempt>, tenantSlug: string): ReplyAttempt => ({
    reviewId: raw.review_id,
    tenantSlug,
    connectionId: raw.connection_id,
    grantId: raw.consent_grant_id,
    textHash: raw.text_hash,
    attemptedAt: new Date(raw.attempted_at).toISOString(),
    sentAt: new Date(raw.sent_at).toISOString(),
    confirmedAt: raw.confirmed_at === null ? null : new Date(raw.confirmed_at).toISOString(),
  });
  /** A read that finds no table finds no attempt: none can have been written. Every other failure throws. */
  async function read<T>(op: string, none: T, fn: () => Promise<T>): Promise<T> {
    try {
      return await run(op, fn);
    } catch (error) {
      if (tableMissing(error) || (noRelationship(error) && !(await tableExists()))) return none;
      throw error;
    }
  }
  async function tableExists(): Promise<boolean> {
    const op = "replyAttempts.tableExists";
    try {
      await run(op, () => rows(op, z.object({ review_id: z.string() }), client.from(REPLY_ATTEMPTS_TABLE).select("review_id").limit(1)));
      return true;
    } catch (error) {
      if (tableMissing(error)) return false;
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

  const Id = z.object({ review_id: z.string() });
  async function update(op: string, slug: string, reviewId: string, values: Record<string, string | null>) {
    const tenantId = await tenantIdFor(op, slug);
    await exec(op, client.from(REPLY_ATTEMPTS_TABLE).update(values).eq("tenant_id", tenantId).eq("review_id", reviewId));
  }

  return {
    mark: (slug, reviewId, patch) =>
      run("replyAttempts.mark", () =>
        update("replyAttempts.mark", slug, reviewId, {
          ...(patch.sentAt ? { sent_at: patch.sentAt } : {}),
          ...(patch.confirmedAt ? { confirmed_at: patch.confirmedAt } : {}),
        }),
      ),
    claim: (slug, reviewId, now, until) =>
      run("replyAttempts.claim", async () => {
        const op = "replyAttempts.claim";
        const tenantId = await tenantIdFor(op, slug);
        // One conditional UPDATE, so two settlers cannot both take it.
        const query = client
          .from(REPLY_ATTEMPTS_TABLE)
          .update({ settling_until: until.toISOString() })
          .eq("tenant_id", tenantId)
          .eq("review_id", reviewId)
          .or(`settling_until.is.null,settling_until.lt.${now.toISOString()}`)
          .select("review_id");
        return (await rows(op, Id, query)).length > 0;
      }),
    release: (slug, reviewId) => run("replyAttempts.release", () => update("replyAttempts.release", slug, reviewId, { settling_until: null })),
    open: (a) =>
      run("replyAttempts.open", async () => {
        const op = "replyAttempts.open";
        const tenantId = await tenantIdFor(op, a.tenantSlug);
        const row = { review_id: a.reviewId, tenant_id: tenantId, connection_id: a.connectionId, consent_grant_id: a.grantId, text_hash: a.textHash, attempted_at: a.attemptedAt, sent_at: a.sentAt };
        const query = client.from(REPLY_ATTEMPTS_TABLE).upsert(row, { onConflict: "tenant_id,review_id", ignoreDuplicates: true }).select("review_id");
        return (await rows(op, Id, query)).length > 0;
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
