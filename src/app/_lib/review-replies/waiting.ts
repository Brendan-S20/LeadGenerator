import type { GbpStore } from "@/app/_lib/gbp/store";
import { packRefusesReplies } from "./drafts";
import type { ReviewRepliesStore } from "./store";

/**
 * How many drafts wait for this owner's approval now, for a digest held or
 * retried since they were made: a draft on a cached review of a live
 * connection with no reply on Google. Zero when the plan, a health business
 * type or the consent no longer lets the owner approve one. "no_type": drafts
 * wait and the business has no type, which may yet be set, so the digest is
 * kept rather than closed.
 */
export async function countWaitingDrafts(
  slug: string,
  deps: {
    readonly gbpStore: GbpStore;
    readonly replies: ReviewRepliesStore;
    readonly planAllows: (slug: string) => Promise<boolean>;
    readonly packOf: (slug: string) => Promise<string | null>;
  },
): Promise<number | "no_type"> {
  if (!(await deps.planAllows(slug))) return 0;
  const pack = await deps.packOf(slug);
  if (pack && packRefusesReplies(pack)) return 0;
  if (!(await deps.gbpStore.activeGrant(slug, "reviews"))) return 0;
  const unanswered = new Set<string>();
  for (const c of await deps.gbpStore.connections(slug)) {
    if (c.revokedAt) continue;
    for (const r of await deps.gbpStore.reviews(c.id)) if (!r.ownerReply?.trim()) unanswered.add(r.id);
  }
  const waiting = (await deps.replies.list(slug)).filter((r) => r.status === "drafted" && unanswered.has(r.reviewId)).length;
  return !pack && waiting > 0 ? "no_type" : waiting;
}
