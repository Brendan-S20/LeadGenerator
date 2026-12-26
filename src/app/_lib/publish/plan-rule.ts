import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { PUBLISH_TEST_MODE_ALLOWED } from "@/lib/domains/published";

/** Its own file, free of the billing provider, so the media swap can use it (INV-29, SR4). */

/** Why this plan cannot publish, or null when it can. */
export function planRefusal(sub: Pick<SubscriptionRecord, "state" | "live">, allowTestMode: boolean = PUBLISH_TEST_MODE_ALLOWED): "plan_not_active" | "test_mode" | null {
  if (sub.state !== "active") return "plan_not_active";
  if (sub.live === true) return null;
  if (sub.live === false) return allowTestMode ? null : "test_mode";
  return "plan_not_active";
}
