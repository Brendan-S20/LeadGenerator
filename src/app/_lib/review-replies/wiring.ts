import type { GbpStore } from "@/app/_lib/gbp/store";
import { appGbpStore, liveManagerAdapters } from "@/app/_lib/gbp/wiring";
import type { ReviewReplyPoster } from "@/lib/reviews/publish";
import { memoryReviewRepliesStore, type ReviewRepliesStore } from "./store";

/**
 * What the /account and /ops surfaces read by default (issue #69).
 *
 * The Business Profile store is #160's `appGbpStore()`: null until the
 * postgres adapter lands with migrations 0046 and 0051, so every surface here
 * reads "not connected" and every action refuses. The reply store is memory
 * only until migration 0053 is approved and applied.
 *
 * The poster is the manager model (#160, INV-5): CustomerReady calls Google
 * as its own manager account, with the credential in the environment. No
 * owner token is read or stored anywhere. It is built only when both
 * `GBP_ENABLED` and `REVIEW_REPLIES_LIVE` are true (`owner.ts` checks before
 * it calls `livePoster`), and neither is.
 */

let replies: ReviewRepliesStore | null = null;
let gbpOverride: GbpStore | null | undefined;

export function replyWiring(): { gbpStore: GbpStore | null; replies: ReviewRepliesStore } {
  replies ??= memoryReviewRepliesStore();
  return { gbpStore: gbpOverride === undefined ? appGbpStore() : gbpOverride, replies };
}

/** The live poster, as CustomerReady's manager account. Throws when the manager credential is not configured. */
export function livePoster(): ReviewReplyPoster {
  return liveManagerAdapters().gbp;
}

/** Tests: install stores (or null to reset). */
export function installReplyWiringForTests(next: { gbpStore: GbpStore | null; replies: ReviewRepliesStore } | null): void {
  gbpOverride = next ? next.gbpStore : undefined;
  replies = next?.replies ?? null;
}
