import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import { dueByOf, type NoticePayload, type OutboxRow, type OutboxStore } from "./outbox";

/**
 * The outbox over `owner_notice_outbox` (migration 0086, applied in
 * production, verified Dec 22, 2026). While the approval constants are false
 * the drain only counts the held rows, and nothing enqueues without a write we
 * made. Service role only
 * (0086 enables RLS and grants no client role). Tenant is resolved from the slug.
 */

export const OWNER_NOTICE_OUTBOX_TABLE = "owner_notice_outbox";
const COLS = "id, kind, dedupe_key, payload, created_at, due_by, attempts, last_attempt_at, last_error, sent_at, gave_up_at, tenants!inner(slug)";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const At = (s: string) => new Date(new Date(s).toISOString());
const AtOrNull = (s: string | null) => (s === null ? null : At(s));

const Line = z.object({ field: z.string(), label: z.string(), after: z.string() });
const Payload = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("gbp_change"), actionId: z.string(), changes: z.array(Line).min(1), changedAt: Timestamp }),
  z.object({ kind: z.literal("reply_digest"), count: z.number().int().min(1) }),
  z.object({ kind: z.literal("reply_posted"), postedAt: Timestamp }),
  z.object({ kind: z.literal("reply_unconfirmed"), sentAt: Timestamp }),
]);
const Raw = z.object({
  id: z.string(),
  kind: z.enum(["gbp_change", "reply_digest", "reply_posted", "reply_unconfirmed"]),
  dedupe_key: z.string(),
  payload: Payload,
  created_at: Timestamp,
  due_by: Timestamp,
  attempts: z.number().int(),
  last_attempt_at: Timestamp.nullable(),
  last_error: z.string().nullable(),
  sent_at: Timestamp.nullable(),
  gave_up_at: Timestamp.nullable(),
  tenants: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).length(1)]),
});

function toRow(raw: z.infer<typeof Raw>): OutboxRow {
  const t = raw.tenants;
  return {
    id: raw.id,
    tenantSlug: Array.isArray(t) ? t[0]!.slug : t.slug,
    kind: raw.kind,
    dedupeKey: raw.dedupe_key,
    payload: raw.payload as NoticePayload,
    createdAt: At(raw.created_at),
    dueBy: At(raw.due_by),
    attempts: raw.attempts,
    lastAttemptAt: AtOrNull(raw.last_attempt_at),
    lastError: raw.last_error,
    sentAt: AtOrNull(raw.sent_at),
    gaveUpAt: AtOrNull(raw.gave_up_at),
  };
}

export function postgresOutboxStore(h: PgHelpers): OutboxStore {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;
  const read = (op: string, tenantId: string, kind: string, key: string) =>
    one(op, Raw, client.from(OWNER_NOTICE_OUTBOX_TABLE).select(COLS).eq("tenant_id", tenantId).eq("kind", kind).eq("dedupe_key", key).maybeSingle());

  return {
    enqueue: (input) =>
      run("ownerNotices.enqueue", async () => {
        const op = "ownerNotices.enqueue";
        const tenantId = await tenantIdFor(op, input.tenantSlug);
        // ON CONFLICT DO NOTHING on (tenant, kind, dedupe_key), then read the winner back.
        await rows(
          op,
          z.object({ id: z.string() }),
          client
            .from(OWNER_NOTICE_OUTBOX_TABLE)
            .upsert(
              { tenant_id: tenantId, kind: input.payload.kind, dedupe_key: input.dedupeKey, payload: input.payload, created_at: input.now.toISOString(), due_by: dueByOf(input.now).toISOString() },
              { onConflict: "tenant_id,kind,dedupe_key", ignoreDuplicates: true },
            )
            .select("id"),
        );
        const raw = await read(op, tenantId, input.payload.kind, input.dedupeKey);
        if (!raw) throw new DbError("not_found", op);
        return toRow(raw);
      }),

    countUnsent: (kinds) =>
      run("ownerNotices.countUnsent", async () => {
        const op = "ownerNotices.countUnsent";
        if (kinds.length === 0) return 0;
        const ids = await pageAll(op, z.object({ id: z.string() }), (from, to) =>
          client.from(OWNER_NOTICE_OUTBOX_TABLE).select("id").is("sent_at", null).is("gave_up_at", null).in("kind", [...kinds]).order("id", { ascending: true }).range(from, to),
        );
        return ids.length;
      }),

    pending: (limit, kinds) =>
      run("ownerNotices.pending", async () => {
        const op = "ownerNotices.pending";
        if (kinds.length === 0) return [];
        const raws = await rows(op, Raw, client.from(OWNER_NOTICE_OUTBOX_TABLE).select(COLS).is("sent_at", null).is("gave_up_at", null).in("kind", [...kinds]).order("created_at", { ascending: true }).limit(limit));
        return raws.map(toRow);
      }),

    markSent: (id, at) =>
      run("ownerNotices.markSent", async () => {
        const op = "ownerNotices.markSent";
        const done = await rows(op, z.object({ id: z.string() }), client.from(OWNER_NOTICE_OUTBOX_TABLE).update({ sent_at: at.toISOString(), last_attempt_at: at.toISOString(), last_error: null }).eq("id", id).is("sent_at", null).select("id"));
        return done.length > 0;
      }),

    markFailed: (id, at, error, giveUp) =>
      run("ownerNotices.markFailed", async () => {
        const op = "ownerNotices.markFailed";
        const cur = await one(op, z.object({ attempts: z.number().int() }), client.from(OWNER_NOTICE_OUTBOX_TABLE).select("attempts").eq("id", id).is("sent_at", null).maybeSingle());
        if (!cur) return;
        await rows(
          op,
          z.object({ id: z.string() }),
          client
            .from(OWNER_NOTICE_OUTBOX_TABLE)
            .update({ attempts: cur.attempts + 1, last_attempt_at: at.toISOString(), last_error: error.slice(0, 80), gave_up_at: giveUp ? at.toISOString() : null })
            .eq("id", id)
            .is("sent_at", null)
            .select("id"),
        );
      }),
  };
}
