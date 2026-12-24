import type { GbpStore } from "@/app/_lib/gbp/store";
import { alertOf } from "./post";
import type { OwnerReplyDeps } from "./owner";
import { asSettler, record } from "./recovery";
import type { ReviewRepliesStore } from "./store";

/**
 * Issue #69: how the operator settles an attempt we could not confirm, after
 * looking at the profile themselves. Run by hand (`scripts/review-attempts.ts`),
 * with no web surface. It never calls Google.
 *
 *   list <tenant>                  the open attempts
 *   posted <tenant> <reviewId>     it is on Google: log it and queue the notice
 *   not-posted <tenant> <reviewId> it is not: remove the record. A reply still
 *                                  approved is then posted by the daily job.
 */

export interface OpsSettleDeps {
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
  readonly deps?: OwnerReplyDeps;
  readonly now?: () => Date;
  readonly out: (line: string) => void;
}

export const OPS_SETTLE_USAGE = "usage: review-attempts list <tenant> | posted <tenant> <reviewId> | not-posted <tenant> <reviewId>";

/** Returns the exit code. */
export async function settleByHand(args: readonly string[], input: OpsSettleDeps): Promise<number> {
  const [verb, slug, reviewId, extra] = args;
  const { gbpStore, replies, deps = {}, out } = input;
  if (verb === "list" && slug && reviewId === undefined) {
    const open = await replies.attempts.list(slug);
    for (const a of open) out(`${a.reviewId}\tsent ${a.sentAt}${a.confirmedAt ? "\taccepted by Google" : ""}`);
    out(`${open.length} open`);
    return 0;
  }
  if ((verb !== "posted" && verb !== "not-posted") || !slug || !reviewId || extra !== undefined) {
    out(OPS_SETTLE_USAGE);
    return 2;
  }
  const found = await replies.attempts.get(slug, reviewId);
  if (!found) {
    out("no open attempt for that tenant and review");
    return 1;
  }
  // Google accepted the write, so it cannot be "not posted".
  if (verb === "not-posted" && found.confirmedAt) {
    out("Google accepted this write. Use posted.");
    return 1;
  }
  const ctx = { gbpStore, replies, gbp: null, now: input.now?.() ?? new Date(), deps, alert: alertOf(deps) };
  const outcome = await asSettler(found, ctx, async (attempt) => {
    if (verb === "posted") return await record(attempt, ctx);
    await replies.attempts.close(slug, reviewId);
    return "cleared";
  });
  out(outcome === "recorded" ? "recorded as posted" : outcome === "cleared" ? "record removed" : "not settled, try again in a few minutes");
  return outcome === "recorded" || outcome === "cleared" ? 0 : 1;
}
