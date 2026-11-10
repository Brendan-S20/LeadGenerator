import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { CALL_TRACKING_LIVE } from "./flag";

/**
 * Who gets call tracking: Command, on an active or past-due plan, while
 * CALL_TRACKING_LIVE is on. Plan gating moves to #62's entitlements when it
 * lands; until then this is the one test, read by /account, the actions and
 * the site swap.
 */
export function callTrackingAllows(subscription: Pick<SubscriptionRecord, "state" | "tier">, live: boolean = CALL_TRACKING_LIVE): boolean {
  return live && subscription.tier === "command" && (subscription.state === "active" || subscription.state === "past_due");
}
