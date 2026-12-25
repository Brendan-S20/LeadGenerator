import type { GbpStore } from "@/app/_lib/gbp/store";
import type { OutboxRow } from "./outbox";
import { postedKey } from "./posted-key";

const UNRECORDED = "unrecorded:";

/**
 * Stamps `action_log.notified_at` for the write a sent notice reports, so the
 * 36-hour alert (`ops/unnotified.ts`) flags only owners who were not told.
 *
 * A `gbp_change` notice names its action, or, when the log row was lost, the
 * write attempt (`unrecorded:<id>`), which the recovered row carries in its
 * payload. A `reply_posted` notice names neither:
 * its dedupe key is `postedKey(review id, when it was sent)`, the key
 * `review-replies/recovery.ts` queues it under, and the review id is the
 * action's target. Only actions performed no later than the notice was queued are
 * stamped. A digest reports no write, and `reply_unconfirmed` reports one we
 * could not confirm, so neither stamps anything.
 */
export async function stampNotified(store: GbpStore, row: OutboxRow, at: Date): Promise<void> {
  if (row.payload.kind === "gbp_change") {
    const { actionId } = row.payload;
    if (!actionId.startsWith(UNRECORDED)) return void (await store.markNotified(row.tenantSlug, actionId, at));
    // Not logged yet: recovery stamps the row when it writes it (`gbp/write-recovery.ts`).
    const attemptId = actionId.slice(UNRECORDED.length);
    for (const a of await store.actions(row.tenantSlug)) {
      if (!a.notifiedAt && (a.payload as { attemptId?: string } | null)?.attemptId === attemptId) await store.markNotified(row.tenantSlug, a.id, at);
    }
  } else if (row.payload.kind === "reply_posted") {
    const sent = new Date(row.payload.postedAt);
    for (const a of await store.actions(row.tenantSlug)) {
      if (a.action !== "replyToReview" || a.notifiedAt || a.performedAt.getTime() > row.createdAt.getTime()) continue;
      if (postedKey(a.target, sent) === row.dedupeKey) await store.markNotified(row.tenantSlug, a.id, at);
    }
  }
}
