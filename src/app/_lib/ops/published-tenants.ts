import { listSubscriptionSlugs, loadSubscription } from "@/app/_lib/billing/store";

/**
 * Every tenant that has ever been published, across tenants: the slugs the
 * quote-request retry cron walks (`src/app/_lib/leads/delivery.ts`), since only
 * a published site can have taken a request. An ops loader, so the
 * cross-tenant list stays behind the ADR-0017 fence, as
 * `ended-subscriptions.ts` does for the purge. Slugs only; read by the cron
 * behind CRON_SECRET, never by a page.
 */
export async function loadPublishedTenantSlugs(): Promise<string[]> {
  const out: string[] = [];
  for (const slug of await listSubscriptionSlugs()) {
    if ((await loadSubscription(slug)).publishedAt !== null) out.push(slug);
  }
  return out;
}
