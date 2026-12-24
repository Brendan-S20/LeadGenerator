import type { GbpStore } from "@/app/_lib/gbp/store";
import type { OutboxRow } from "./outbox";
import { postedKey } from "./posted-key";

/**
 * Stamps `action_log.notified_at` for the write a sent notice reports, so the
 * 36-hour alert (`ops/unnotified.ts`) flags only owners who were not told.
 *
 * A `gbp_change` notice names its action. A `reply_posted` notice does not:
 * its dedupe key is `postedKey(review id, when it was sent)`, the key
 * `review-replies/recovery.ts` queues it under, and the review id is the
 * action's target. Only actions performed no later than the notice was queued are
 * stamped. A digest reports no write.
 */
export async function stampNotified(store: GbpStore, row: OutboxRow, at: Date): Promise<void> {
  if (row.payload.kind === "gbp_change") {
    await store.markNotified(row.tenantSlug, row.payload.actionId, at);
  } else if (row.payload.kind === "reply_posted") {
    const sent = new Date(row.payload.postedAt);
    for (const a of await store.actions(row.tenantSlug)) {
      if (a.action !== "replyToReview" || a.notifiedAt || a.performedAt.getTime() > row.createdAt.getTime()) continue;
      if (postedKey(a.target, sent) === row.dedupeKey) await store.markNotified(row.tenantSlug, a.id, at);
    }
  }
}
