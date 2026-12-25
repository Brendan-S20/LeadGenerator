import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspectVertical } from "@/app/_lib/sites/store";
import { replyPlanAllows } from "./owner";
import { replyWiring } from "./wiring";
import { removeUnrefreshedContent, sweepReplyContent, withdrawReplyContent, type SweepOutcome, type Withdrawal } from "./withdraw";

/** Production wiring for `./withdraw.ts`. Not behind a flag: deleting is always allowed (INV-6). */

/** After a saved plan change that no longer includes drafted replies. Never throws. */
export async function withdrawRepliesOnPlanChange(slug: string): Promise<Withdrawal | null> {
  try {
    const { gbpStore, replies } = replyWiring();
    // Only a customer who turned replies on has anything to withdraw.
    if (!gbpStore || !(await gbpStore.activeGrant(slug, "reviews"))) return null;
    return await withdrawReplyContent(slug, { gbpStore, replies });
  } catch {
    // The daily sweep tries again.
    console.error(JSON.stringify({ event: "review_reply.delete_failed", tenant: slug }));
    return { status: "failed" };
  }
}

/** After a saved plan change to one with no daily review refresh. Never throws. */
export async function dropUnrefreshedOnPlanChange(slug: string): Promise<Withdrawal | null> {
  try {
    const { gbpStore } = replyWiring();
    return gbpStore ? await removeUnrefreshedContent(slug, { gbpStore }) : null;
  } catch {
    // The daily sweep tries again.
    console.error(JSON.stringify({ event: "review_reply.delete_failed", tenant: slug }));
    return { status: "failed" };
  }
}

export async function sweepRepliesContent(): Promise<SweepOutcome> {
  const { gbpStore, replies } = replyWiring();
  if (!gbpStore) return { removed: 0, failed: 0 };
  return sweepReplyContent({
    gbpStore,
    replies,
    subscription: (slug) => loadSubscription(slug),
    planAllows: async (slug) => replyPlanAllows(await loadSubscription(slug)),
    packOf: (slug) => loadProspectVertical(slug),
  });
}
