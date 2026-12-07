import { loadSubscription } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/billing/tier-caps";

/**
 * Issue #487: the plan a build is made for, so its page caps apply. An unpaid
 * or unreadable plan builds at the default (Foundation) caps.
 */
export async function planTierFor(slug: string): Promise<TierId | undefined> {
  try {
    const plan = await loadSubscription(slug);
    return plan.state === "active" || plan.state === "past_due" ? (plan.tier ?? undefined) : undefined;
  } catch {
    return undefined;
  }
}
