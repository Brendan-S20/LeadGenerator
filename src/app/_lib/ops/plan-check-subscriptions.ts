import type { CheckedSubscription } from "@/app/_lib/billing/plan-check";
import { storeDb } from "@/app/_lib/data-backend";

/**
 * Issue #62: every subscription, across tenants, with only the fields the
 * plan check reads (`src/app/_lib/billing/plan-check.ts`). An ops loader, so
 * the cross-tenant list stays behind the ADR-0017 fence, as
 * `published-tenants.ts` does for the quote-request retry. Read by the
 * plan-check cron behind CRON_SECRET, never by a page. A failed read throws.
 */
export async function loadPlanCheckSubscriptions(): Promise<CheckedSubscription[]> {
  const rows = await storeDb().subscriptions.listForOps();
  return rows.map((r) => ({ slug: r.slug, state: r.state, tier: r.tier, processedEventKeys: r.processedEventKeys, updatedAt: r.updatedAt }));
}
