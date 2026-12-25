import { enqueueNotice, type OutboxStore } from "@/app/_lib/owner-notices/outbox";
import { postedKey } from "@/app/_lib/owner-notices/posted-key";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import type { ReviewRepliesStore } from "./store";
import { replyWiring } from "./wiring";

/**
 * Issue #69: queues the "we couldn't confirm your Google reply posted" notice.
 * Called only where the owner's own disconnect or turn-off ends drafted
 * replies, after the last short read (`./last-read.ts`). Not for a withdrawal
 * of ours (plan change or end, health practice): the email says the owner did it.
 *
 * One row per attempt, keyed on the review and the first send. It never throws
 * and is waited for only briefly: the owner's action has already happened. The
 * drain asks again before sending whether the send is still unconfirmed.
 */

/** The most an owner's disconnect or turn-off is held for this. */
export const UNCONFIRMED_QUEUE_MS = 1_000;

export interface QueueUnconfirmedInput {
  readonly replies?: ReviewRepliesStore;
  /** Tests. Omitted: the app's outbox. */
  readonly outbox?: OutboxStore | null;
  /** Only attempts made on these connections. Omitted: every open one of the tenant. */
  readonly connectionIds?: ReadonlySet<string>;
  readonly now: Date;
  readonly log?: (line: string) => void;
}

export async function queueUnconfirmed(slug: string, input: QueueUnconfirmedInput): Promise<void> {
  const log = input.log ?? ((l: string) => console.warn(l));
  const failed = () => log(`[notices] reply_unconfirmed not queued for ${slug}`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const queue = async () => {
      const replies = input.replies ?? replyWiring().replies;
      const open = (await replies.attempts.list(slug)).filter((a) => !a.confirmedAt && (input.connectionIds?.has(a.connectionId) ?? true));
      if (open.length === 0) return;
      const outbox = input.outbox === undefined ? appOutboxStore() : input.outbox;
      await Promise.all(
        open.map((a) =>
          enqueueNotice(outbox, { tenantSlug: slug, dedupeKey: postedKey(a.reviewId, new Date(a.attemptedAt)), payload: { kind: "reply_unconfirmed", sentAt: a.attemptedAt }, now: input.now }, log),
        ),
      );
    };
    const late = new Promise<void>((done) => {
      timer = setTimeout(() => {
        failed();
        done();
      }, UNCONFIRMED_QUEUE_MS);
    });
    await Promise.race([queue(), late]);
  } catch {
    failed();
  } finally {
    clearTimeout(timer);
  }
}
