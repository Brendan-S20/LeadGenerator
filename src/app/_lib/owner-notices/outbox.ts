import { randomUUID } from "node:crypto";

/**
 * The owner notice outbox (issues #64 and #69; Terms section 3, INV-2).
 *
 * Three notices are owed within 48 hours of something we did for the owner:
 * the profile change email (`gbp_change`), the review reply digest
 * (`reply_digest`) and the reply posted email (`reply_posted`). A fourth,
 * `reply_unconfirmed`, tells an owner who disconnected or turned drafted
 * replies off that we could not confirm a reply posted (migration 0092, NOT
 * APPLIED: until it is, the database refuses the kind). A row is
 * written when the notice becomes due, and `drain.ts` sends it, retrying on
 * every run until it goes out. The table is migration 0086 (applied in
 * production, verified Dec 22, 2026).
 *
 * A payload holds our own values only (INV-6): never a review, a reviewer's
 * name, a reply or anything Google returned. Nothing here sends mail.
 */

export type NoticeKind = "gbp_change" | "reply_digest" | "reply_posted" | "reply_unconfirmed";
export const NOTICE_KINDS: readonly NoticeKind[] = ["gbp_change", "reply_digest", "reply_posted", "reply_unconfirmed"];

/** The promise: 48 hours from the change. */
export const NOTICE_WINDOW_MS = 48 * 60 * 60 * 1000;
/** Hourly cron: 72 tries is three days. After that the row is closed and ops is told. */
export const NOTICE_MAX_ATTEMPTS = 72;

export interface ChangeLine {
  readonly field: string;
  readonly label: string;
  readonly after: string;
}

export type NoticePayload =
  | { readonly kind: "gbp_change"; readonly actionId: string; readonly changes: readonly ChangeLine[]; readonly changedAt: string }
  | { readonly kind: "reply_digest"; readonly count: number }
  | { readonly kind: "reply_posted"; readonly postedAt: string }
  /** When we first sent the reply. No review, name or reply words. */
  | { readonly kind: "reply_unconfirmed"; readonly sentAt: string };

export interface OutboxRow {
  readonly id: string;
  readonly tenantSlug: string;
  readonly kind: NoticeKind;
  readonly dedupeKey: string;
  readonly payload: NoticePayload;
  readonly createdAt: Date;
  readonly dueBy: Date;
  readonly attempts: number;
  readonly lastAttemptAt: Date | null;
  readonly lastError: string | null;
  readonly sentAt: Date | null;
  readonly gaveUpAt: Date | null;
}

export interface EnqueueInput {
  readonly tenantSlug: string;
  readonly dedupeKey: string;
  readonly payload: NoticePayload;
  readonly now: Date;
}

export interface OutboxStore {
  /** Idempotent on (tenant, kind, dedupeKey): a second call returns the first row and changes nothing. */
  enqueue(input: EnqueueInput): Promise<OutboxRow>;
  /** Unsent, not given up, of `kinds` only, oldest first. A held kind's rows never take a place in the batch. */
  pending(limit: number, kinds: readonly NoticeKind[]): Promise<OutboxRow[]>;
  /** How many unsent, not given up rows of `kinds` there are. Also the outbox's reachability probe: it throws when the table cannot be read. */
  countUnsent(kinds: readonly NoticeKind[]): Promise<number>;
  /** Only while the row is still unsent. Returns whether a row changed. */
  markSent(id: string, at: Date): Promise<boolean>;
  markFailed(id: string, at: Date, error: string, giveUp: boolean): Promise<void>;
}

export function dueByOf(now: Date): Date {
  return new Date(now.getTime() + NOTICE_WINDOW_MS);
}

export function memoryOutboxStore(): OutboxStore & { all: () => OutboxRow[] } {
  const rows: OutboxRow[] = [];
  const set = (id: string, patch: Partial<OutboxRow>) => {
    const i = rows.findIndex((r) => r.id === id);
    if (i >= 0) rows[i] = { ...rows[i]!, ...patch };
  };
  return {
    all: () => [...rows],
    async enqueue(input) {
      const kind = input.payload.kind;
      const existing = rows.find((r) => r.tenantSlug === input.tenantSlug && r.kind === kind && r.dedupeKey === input.dedupeKey);
      if (existing) return existing;
      const row: OutboxRow = {
        id: randomUUID(),
        tenantSlug: input.tenantSlug,
        kind,
        dedupeKey: input.dedupeKey,
        payload: input.payload,
        createdAt: input.now,
        dueBy: dueByOf(input.now),
        attempts: 0,
        lastAttemptAt: null,
        lastError: null,
        sentAt: null,
        gaveUpAt: null,
      };
      rows.push(row);
      return row;
    },
    async countUnsent(kinds) {
      return rows.filter((r) => !r.sentAt && !r.gaveUpAt && kinds.includes(r.kind)).length;
    },
    async pending(limit, kinds) {
      return rows.filter((r) => !r.sentAt && !r.gaveUpAt && kinds.includes(r.kind)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).slice(0, limit);
    },
    async markSent(id, at) {
      const row = rows.find((r) => r.id === id);
      if (!row || row.sentAt) return false;
      set(id, { sentAt: at, attempts: row.attempts + 1, lastAttemptAt: at, lastError: null });
      return true;
    },
    async markFailed(id, at, error, giveUp) {
      const row = rows.find((r) => r.id === id);
      if (!row || row.sentAt) return;
      set(id, { attempts: row.attempts + 1, lastAttemptAt: at, lastError: error.slice(0, 80), gaveUpAt: giveUp ? at : null });
    },
  };
}

/**
 * Queues a notice. Never throws: the write it reports has already happened,
 * so a failure here is logged (slug and kind only) and the caller carries on.
 */
export async function enqueueNotice(store: OutboxStore | null, input: EnqueueInput, log: (line: string) => void = (l) => console.warn(l)): Promise<boolean> {
  if (!store) {
    log(`[notices] ${input.payload.kind} not queued for ${input.tenantSlug} (no outbox)`);
    return false;
  }
  try {
    await store.enqueue(input);
    return true;
  } catch {
    log(`[notices] ${input.payload.kind} not queued for ${input.tenantSlug} (outbox write failed)`);
    return false;
  }
}
