import { loadSubscription } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/billing/tier-caps";

/**
 * Issue #487: the plan a build is made for, so its page caps apply. An unpaid
 * plan builds at the default (Foundation) caps. A plan that cannot be read
 * throws: building a paying Growth or Command account at Foundation's caps
 * would quietly cut its pages, and guessing higher would grant pages nobody
 * paid for. The caller fails the build as it fails any other read, and the
 * site that is serving stays as it is.
 */
export async function planTierFor(slug: string): Promise<TierId | undefined> {
  const plan = await loadSubscription(slug);
  return plan.state === "active" || plan.state === "past_due" ? (plan.tier ?? undefined) : undefined;
}
