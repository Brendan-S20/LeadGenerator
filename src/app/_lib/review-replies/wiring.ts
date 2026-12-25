import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { noticeApproved, noticeReady } from "@/app/_lib/owner-notices/gate";
import { appGbpStore, liveManagerAdapters } from "@/app/_lib/gbp/wiring";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { memoryReviewRepliesStore, type ReviewRepliesStore } from "./store";
import { postgresReviewRepliesStore } from "./store-postgres";
import type { GbpProvider } from "@/lib/providers/types";

/**
 * What the /account and /ops surfaces read by default (issue #69).
 *
 * The Business Profile store is #160's `appGbpStore()`: the postgres store in
 * postgres mode, else null, and with null every surface here reads "not
 * connected" and every action refuses. The reply store is chosen the same way:
 * `postgresReviewRepliesStore` when the backend is postgres and the `Db` in
 * hand is the shared adapter, otherwise (files mode, fakes, tests, a
 * misconfigured backend) one in-memory store for the process. Migration 0053
 * is NOT APPLIED, so the postgres store cannot work against the live database
 * yet; nothing reaches it while `REVIEW_REPLIES_LIVE` is false, and the flag
 * must not turn on before 0053 is approved and applied.
 *
 * The poster is the manager model (#160, INV-5): CustomerReady calls Google
 * as its own manager account, with the credential in the environment. No
 * owner token is read or stored anywhere. It is built only when both
 * `GBP_ENABLED` and `REVIEW_REPLIES_LIVE` are true (`owner.ts` checks before
 * it calls `livePoster`), and neither is.
 */

/** A test's installed store, or the process's memory store once one is needed. */
let installed: ReviewRepliesStore | null = null;
let memory: ReviewRepliesStore | null = null;
let gbpOverride: GbpStore | null | undefined;

export function replyWiring(): { gbpStore: GbpStore | null; replies: ReviewRepliesStore } {
  const replies = installed ?? appPostgresReplies() ?? (memory ??= memoryReviewRepliesStore());
  return { gbpStore: gbpOverride === undefined ? appGbpStore() : gbpOverride, replies };
}

/** The postgres reply store, or null where `appGbpStore()` is null too. Never throws. */
function appPostgresReplies(): ReviewRepliesStore | null {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresReviewRepliesStore(helpers) : null;
  } catch {
    return null;
  }
}

/** What posting a reply asks of Google: the one review as it is now, then the write. */
export type ReviewReplyGbp = Pick<GbpProvider, "getReview" | "replyToReview"> & {
  /** Throws when a posted reply's notice could not be queued. Asked before the attempt is recorded. */
  readonly ready?: () => Promise<void>;
  /** The read with no notice check first, so the request leaves at once (`./last-read.ts`). */
  readonly readNow?: GbpProvider["getReview"];
};

/**
 * The live poster, as CustomerReady's manager account. INV-2: a reply is
 * posted only when its 48-hour notice can be sent. Throws when that notice is
 * not approved (so `owner.ts` has no poster and posts nothing) or the manager
 * credential is not configured. The outbox is checked before the first Google
 * call of each post (`getReview`), and again (`ready`) before the attempt is
 * recorded, so a notice that cannot be queued never leaves a record behind.
 */
export function livePoster(): ReviewReplyGbp {
  if (!noticeApproved("reply_posted")) throw new Error("the reply posted notice is not approved to send");
  const gbp = liveManagerAdapters().gbp;
  const ready = async () => {
    if (!(await noticeReady("reply_posted"))) throw new Error("the reply posted notice cannot be queued");
  };
  return {
    ready,
    readNow: (ref, reviewId, opts) => gbp.getReview(ref, reviewId, opts),
    getReview: async (ref, reviewId) => {
      await ready();
      return gbp.getReview(ref, reviewId);
    },
    replyToReview: (args, opts) => gbp.replyToReview(args, opts),
  };
}

/** Tests: install stores (or null to reset). */
export function installReplyWiringForTests(next: { gbpStore: GbpStore | null; replies: ReviewRepliesStore } | null): void {
  gbpOverride = next ? next.gbpStore : undefined;
  installed = next?.replies ?? null;
  memory = null;
}
