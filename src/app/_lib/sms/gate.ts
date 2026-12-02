import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { SMS_TEXT_BACK_LIVE } from "./flag";

/**
 * Who gets texting (the missed-call press-1 offer, its one text-back, and
 * replies to customers who texted first): Growth and Command, on an active or
 * past-due plan, while both SMS_TEXT_BACK_LIVE and CALL_TRACKING_LIVE are on
 * (the texts come from the #11 number). Growth was added by #68; Foundation
 * and every other state stay refused. GROWTH_SMS_ALERTS_LIVE does not gate
 * this: it gates only the owner alerts.
 */
export function smsAllows(
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  live: boolean = SMS_TEXT_BACK_LIVE && CALL_TRACKING_LIVE,
): boolean {
  return live && (subscription.tier === "growth" || subscription.tier === "command") && (subscription.state === "active" || subscription.state === "past_due");
}
