import type { SubscriptionRecord } from "@/app/_lib/billing/store";

/**
 * Who may connect a Google Business Profile and change it (issue #64, a
 * Growth feature): Growth and Command, on an active or past-due plan.
 * Disconnecting is never gated by plan (INV-5).
 */
export function gbpPlanAllows(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (subscription.tier === "growth" || subscription.tier === "command") && (subscription.state === "active" || subscription.state === "past_due");
}

/**
 * Whether the plan gets a daily review refresh: Growth (`review-refresh.ts`) and
 * Command (the review-drafts batch), active or past due. The one rule for the
 * refresh and for deleting what is no longer refreshed
 * (`review-replies/withdraw.ts`), so the two cannot drift apart.
 */
export function planGetsReviewRefresh(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (subscription.tier === "growth" || subscription.tier === "command") && (subscription.state === "active" || subscription.state === "past_due");
}

export type GbpPlanOf = (tenantSlug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
