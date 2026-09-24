import type { SubscriptionState } from "@/app/_lib/billing/state";
import { listInterest } from "./interest";
import { listOutbox } from "./outbox";
import { listProspects, type GenerationState } from "./prospects";
import { countByState, listSubscriptions } from "./subscriptions";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * The counts on the front page of the back house. Assembled from the same
 * list functions the detail pages use, so a number here and the length of the
 * list it links to cannot drift apart.
 *
 * Every count is a count of store records: files on disk, or rows in the
 * database in postgres mode (ADR-0017), through the same store list functions
 * either way. None of these numbers should be read as a business metric: a
 * prospect record is an operator's input, not a lead, and a TEST subscription
 * is not revenue. The page says that in as many words.
 */

export interface OpsOverview {
  prospects: number;
  /** Prospects whose site store holds a finished, readable site. */
  generatedSites: number;
  generationByState: Record<GenerationState, number>;
  subscriptions: number;
  subscriptionsByState: Record<SubscriptionState, number>;
  /** Subscription records that say, in the record, that the money was test money. */
  subscriptionsMarkedTest: number;
  interestSubmissions: number;
  outboxMessages: number;
}

export async function collectOverview(roots: OpsRoots = defaultOpsRoots()): Promise<OpsOverview> {
  const prospects = await listProspects(roots);
  const subscriptions = await listSubscriptions(roots);

  const generationByState: Record<GenerationState, number> = {
    none: 0,
    generating: 0,
    ready: 0,
    failed: 0,
  };
  for (const row of prospects) generationByState[row.generation] += 1;

  return {
    prospects: prospects.length,
    generatedSites: generationByState.ready,
    generationByState,
    subscriptions: subscriptions.length,
    subscriptionsByState: countByState(subscriptions),
    subscriptionsMarkedTest: subscriptions.filter((s) => s.test).length,
    interestSubmissions: (await listInterest(roots)).length,
    outboxMessages: listOutbox(roots).length,
  };
}
