import { listSubscriptionSlugs, loadSubscription } from "@/app/_lib/billing/store";

/**
 * Every subscription that has ended (canceled, with when), across tenants:
 * the input to the quote-request retention purge's 30-days-after-the-end rule
 * (ADR-0028 decision 5, `src/app/_lib/leads/purge.ts`). An ops loader, so the
 * cross-tenant list stays behind the ADR-0017 fence, like the loaders the
 * `/api/cron/unnotified` check reads. Slugs and dates only; it is read by the
 * daily cron behind CRON_SECRET, never by a page.
 */
export async function loadEndedSubscriptions(): Promise<Array<{ slug: string; endedAt: Date }>> {
  const out: Array<{ slug: string; endedAt: Date }> = [];
  for (const slug of await listSubscriptionSlugs()) {
    const sub = await loadSubscription(slug);
    if (sub.state === "canceled" && sub.canceledAt !== null) out.push({ slug, endedAt: new Date(sub.canceledAt) });
  }
  return out;
}
