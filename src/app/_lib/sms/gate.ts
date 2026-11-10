import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { SMS_TEXT_BACK_LIVE } from "./flag";

/**
 * Who gets texting: Command, on an active or past-due plan, while both
 * SMS_TEXT_BACK_LIVE and CALL_TRACKING_LIVE are on (the texts come from the
 * #11 number). Growth's text-back is #68's and is not built here.
 */
export function smsAllows(
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  live: boolean = SMS_TEXT_BACK_LIVE && CALL_TRACKING_LIVE,
): boolean {
  return live && subscription.tier === "command" && (subscription.state === "active" || subscription.state === "past_due");
}
