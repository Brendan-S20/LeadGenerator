import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CommandServiceTable } from "@/lib/providers/db";
import { CONTACT_INBOX_LIVE } from "@/app/control/_components/launch-flags";
import { COMMAND_SERVICE_ENABLED } from "./flag";
import { memoryCommandService } from "./memory";

const BACKEND = selectDataBackend();

export function commandServiceStore(): CommandServiceTable {
  return BACKEND === "postgres" ? storeDb().commandService : memoryCommandService();
}

/** The plan half of the gate: Command, active or past due. */
export function commandPlanAllows(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (subscription.state === "active" || subscription.state === "past_due") && subscription.tier === "command";
}

/**
 * The owner-facing switch: the code flag, and the support inbox proven live
 * (`CONTACT_INBOX_LIVE`, KK10-C1), because every Command email replies to it
 * and /account tells the owner it reaches a person (compliance ruling on #70,
 * item 2).
 */
export function commandServiceOn(flag: boolean = COMMAND_SERVICE_ENABLED, inboxLive: boolean = CONTACT_INBOX_LIVE): boolean {
  return flag && inboxLive;
}

export function commandServiceAvailable(subscription: Pick<SubscriptionRecord, "state" | "tier">, enabled = commandServiceOn()): boolean {
  return enabled && commandPlanAllows(subscription);
}
