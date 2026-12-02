import { listSubscriptionSlugs, loadSubscription } from "@/app/_lib/billing/store";
import { replyPlanAllows } from "@/app/_lib/review-replies/owner";

/**
 * Issue #69: every tenant whose plan gets drafted review replies (Command,
 * active or past_due: `replyPlanAllows`), across tenants. The slugs the daily
 * review-draft batch walks (`src/app/_lib/review-replies/tenants.ts`). An ops
 * loader, so the cross-tenant list stays behind the ADR-0017 fence, as
 * `published-tenants.ts` does for the quote-request retry. Slugs only; read by
 * the cron behind CRON_SECRET, never by a page.
 */
export async function loadReplyDraftTenantSlugs(): Promise<string[]> {
  const out: string[] = [];
  for (const slug of await listSubscriptionSlugs()) {
    if (replyPlanAllows(await loadSubscription(slug))) out.push(slug);
  }
  return out;
}
