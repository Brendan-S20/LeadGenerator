import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { CALL_TRACKING_LIVE } from "./flag";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";

/**
 * Who gets call tracking: Command, on an active or past-due plan, while
 * CALL_TRACKING_LIVE is on. Plan gating moves to #62's entitlements when it
 * lands; until then this is the one test, read by /account, the actions and
 * the site swap.
 */
export function callTrackingAllows(subscription: Pick<SubscriptionRecord, "state" | "tier">, live: boolean = CALL_TRACKING_LIVE): boolean {
  return live && subscription.tier === "command" && (subscription.state === "active" || subscription.state === "past_due");
}

/**
 * Who gets a tracking number that forwards calls (issue #68): Command under
 * CALL_TRACKING_LIVE as above, and Growth too once GROWTH_SMS_ALERTS_LIVE is
 * also on. Growth gets the number, the forward and its site swap, and no
 * call log, report or recording (those stay on `callTrackingAllows`).
 */
export function trackingNumberAllows(
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  live: boolean = CALL_TRACKING_LIVE,
  growthLive: boolean = GROWTH_SMS_ALERTS_LIVE,
): boolean {
  if (callTrackingAllows(subscription, live)) return true;
  return live && growthLive && subscription.tier === "growth" && (subscription.state === "active" || subscription.state === "past_due");
}
