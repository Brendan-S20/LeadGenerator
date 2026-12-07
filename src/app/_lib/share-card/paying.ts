import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { isTestTenantSlug } from "@/app/_lib/ops/photo-link-send";
import type { PublishableSite } from "@/app/_lib/publish/pages";
import { servesPlanState } from "@/app/_lib/publish/publish";
import { FIXTURE_REPLAY_CHANNEL } from "@/app/_lib/sites/provider-bootstrap";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { isSampleRecord } from "@/lib/schemas/sample";

/**
 * The share card is for paying customers' sites only (issue #485, Brendan
 * 2026-12-07). Paying is: a claimed tenant, on a live-mode plan in a served
 * state, with a live invoice that took money. The invoice is what keeps a
 * trial or a free plan out: the stored record reads `active` for those too.
 * Samples, `cr-test-` tenants and replayed fixture sites never count.
 */
export function isPayingPlan(sub: SubscriptionRecord): boolean {
  return (
    servesPlanState(sub.state) &&
    sub.accountId !== null &&
    sub.live === true &&
    sub.receipts.some((r) => r.type === "invoice.paid" && r.live === true && r.amountPaidCents > 0)
  );
}

/** Stored data only. A record that cannot be read is not paying. */
export async function getsShareCard(slug: string, site: Pick<PublishableSite, "record" | "channel">): Promise<boolean> {
  if (isSampleSlug(slug) || isTestTenantSlug(slug) || isSampleRecord(site.record.facts) || site.channel === FIXTURE_REPLAY_CHANNEL) return false;
  try {
    return isPayingPlan(await loadSubscription(slug));
  } catch {
    return false;
  }
}
