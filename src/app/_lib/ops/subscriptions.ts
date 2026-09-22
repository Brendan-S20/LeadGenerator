import { loadSubscription, type ReceiptLine } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { isTierId, tierById, type Tier, type TierId } from "@/lib/providers/billing";
import { jsonFileNames } from "./dirs";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Every subscription record, read through `loadSubscription` so the console
 * and the account page can never disagree about what a record means.
 *
 * Enumeration is the one thing the store does not offer (it is keyed by slug,
 * because every request path already knows its slug), so the directory listing
 * happens here: the `.json` files directly inside the subscriptions root. The
 * `checkout/` subdirectory beside them holds provider checkout sessions, not
 * subscriptions, and `jsonFileNames` skips directories for that reason.
 */

export interface SubscriptionRow {
  slug: string;
  state: SubscriptionState;
  tier: TierId | null;
  tierName: string | null;
  priceUsd: number | null;
  ownerEmail: string | null;
  accountId: string | null;
  claimedAt: string | null;
  startedAt: string | null;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
  publishedAt: string | null;
  receipts: ReceiptLine[];
  /** True when the record itself says the money was not real. Never inferred
   * from the environment: a record marked TEST stays marked wherever it is
   * read, and a record that is not marked is not quietly reassured about. */
  test: boolean;
}

export function listSubscriptions(roots: OpsRoots = defaultOpsRoots()): SubscriptionRow[] {
  const root = { subscriptionsRoot: roots.subscriptionsRoot };
  return jsonFileNames(roots.subscriptionsRoot)
    .map((name) => name.slice(0, -".json".length))
    .map((slug) => {
      const record = loadSubscription(slug, root);
      const tier = safeTier(record.tier);
      return {
        slug: record.slug,
        state: record.state,
        tier: record.tier,
        tierName: tier?.name ?? null,
        priceUsd: tier?.priceUsd ?? null,
        ownerEmail: record.ownerEmail,
        accountId: record.accountId,
        claimedAt: record.claimedAt,
        startedAt: record.startedAt,
        currentPeriodEnd: record.currentPeriodEnd,
        canceledAt: record.canceledAt,
        publishedAt: record.publishedAt,
        receipts: record.receipts,
        test: isTestRecord(record.receipts, record.activeSessionId),
      };
    });
}

/**
 * `tierById` throws on an id it does not know, which is right for a checkout
 * path and wrong for a listing: a record written before a ladder change would
 * take the whole page down instead of showing the operator the one row that
 * needs attention. The row keeps the raw `tier` string either way.
 */
function safeTier(id: TierId | null): Tier | null {
  if (id === null) return null;
  return isTierId(id) ? tierById(id) : null;
}

/** A record is test money if any receipt says so, or if the session behind it
 * came from the fake or from Stripe test mode, both of which prefix
 * `cs_test_`. */
function isTestRecord(receipts: readonly ReceiptLine[], activeSessionId: string | null): boolean {
  if (receipts.some((r) => r.test)) return true;
  return typeof activeSessionId === "string" && activeSessionId.startsWith("cs_test");
}

export function countByState(rows: readonly SubscriptionRow[]): Record<SubscriptionState, number> {
  const counts: Record<SubscriptionState, number> = {
    none: 0,
    claimed: 0,
    active: 0,
    past_due: 0,
    canceled: 0,
  };
  for (const row of rows) counts[row.state] += 1;
  return counts;
}
