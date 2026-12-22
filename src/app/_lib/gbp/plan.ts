import type { SubscriptionRecord } from "@/app/_lib/billing/store";

/**
 * Who may connect a Google Business Profile and change it (issue #64, a
 * Growth feature): Growth and Command, on an active or past-due plan.
 * Disconnecting is never gated by plan (INV-5).
 */
export function gbpPlanAllows(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (subscription.tier === "growth" || subscription.tier === "command") && (subscription.state === "active" || subscription.state === "past_due");
}

export type GbpPlanOf = (tenantSlug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
