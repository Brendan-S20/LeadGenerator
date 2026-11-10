import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { memoryReviewRepliesStore, type ReviewRepliesStore } from "./store";

/**
 * The stores the /account and /ops surfaces read by default (issue #69).
 *
 * Memory only, as the Business Profile store is (#147): the postgres adapters
 * for `gbp_connections`, `reviews` and `review_replies` land with migrations
 * 0046 and 0050 once Brendan approves and applies them, and the compliance
 * officer re-reviews them first. While `REVIEW_REPLIES_LIVE` is false nothing
 * calls this: every surface returns before it reads a store.
 *
 * There is no default Business Profile poster. The live adapter needs the
 * owner's decrypted token, which only the OAuth routes (not built, #64) can
 * supply, so approving a reply stores the approval and the post waits.
 */

let gbpStore: GbpStore | null = null;
let replies: ReviewRepliesStore | null = null;

export function replyWiring(): { gbpStore: GbpStore; replies: ReviewRepliesStore } {
  gbpStore ??= memoryGbpStore();
  replies ??= memoryReviewRepliesStore();
  return { gbpStore, replies };
}

/** Tests: install stores (or null to reset to fresh memory ones on next read). */
export function installReplyWiringForTests(next: { gbpStore: GbpStore; replies: ReviewRepliesStore } | null): void {
  gbpStore = next?.gbpStore ?? null;
  replies = next?.replies ?? null;
}
