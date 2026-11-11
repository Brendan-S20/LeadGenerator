import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { GROWTH_SMS_ALERTS_LIVE } from "./flag";

type Plan = Pick<SubscriptionRecord, "state" | "tier">;

/**
 * Who gets owner alerts and the missed-call reply: Growth and Command, on an
 * active or past-due plan, while GROWTH_SMS_ALERTS_LIVE is on. Command is
 * included because it carries everything Growth does. Plan gating moves to
 * #62's entitlements when it lands.
 */
export function growthSmsAllows(plan: Plan, live: boolean = GROWTH_SMS_ALERTS_LIVE): boolean {
  return live && (plan.tier === "growth" || plan.tier === "command") && (plan.state === "active" || plan.state === "past_due");
}
