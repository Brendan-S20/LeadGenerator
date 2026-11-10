import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { DbError } from "@/lib/providers/db/errors";
import { memoryGrowthSms, type GrowthSmsStore } from "@/lib/providers/db/growth-sms";
import { LEAD_CAPTURE_LIVE } from "@/app/control/_components/launch-flags";
import { GROWTH_SMS_ALERTS_LIVE } from "./flag";
import { unwiredGrowthSmsSeam, type GrowthSmsSeam } from "./seam";

/**
 * Issue #68: the store and the sender seam for this process. Files mode
 * keeps an in-memory store. Postgres mode refuses every call until 0052 is
 * applied and its adapter lands (0049's precedent).
 */

export interface TenantInfo {
  readonly plan: Pick<SubscriptionRecord, "state" | "tier">;
  /** business_facts display name. */
  readonly businessName: string;
  readonly timeZone: string;
}

let shared: GrowthSmsStore | null = null;
let storeOverride: GrowthSmsStore | null = null;
let seamOverride: GrowthSmsSeam | null = null;

function refusingStore(): GrowthSmsStore {
  const refuse = async (): Promise<never> => {
    throw new DbError("not_configured", "growthSms", {}, "0052 is not applied; the postgres growth SMS store is not wired.");
  };
  return {
    settings: refuse,
    settingsByMobile: refuse,
    optIn: refuse,
    optOut: refuse,
    grants: refuse,
    actions: refuse,
    claimAlert: refuse,
    finishAlert: refuse,
    alerts: refuse,
  };
}

export function growthSmsStore(): GrowthSmsStore {
  if (storeOverride) return storeOverride;
  if (!shared) shared = selectDataBackend() === "postgres" ? refusingStore() : memoryGrowthSms();
  return shared;
}

/** The real CustomerReady-campaign sender replaces `unwiredGrowthSmsSeam()` here. */
export function growthSmsSeam(): GrowthSmsSeam {
  return seamOverride ?? unwiredGrowthSmsSeam();
}

export async function loadTenantInfo(slug: string): Promise<TenantInfo | null> {
  const [plan, prospect] = await Promise.all([loadSubscription(slug), loadProspect(slug)]);
  if (!prospect) return null;
  return { plan, businessName: prospect.facts.displayName, timeZone: ownerTimeZone(prospect.facts.region) };
}

/** Test hooks. Null restores the real one. */
export function setGrowthSmsStoreForTests(store: GrowthSmsStore | null): void {
  storeOverride = store;
}
export function setGrowthSmsSeamForTests(seam: GrowthSmsSeam | null): void {
  seamOverride = seam;
}

/** The process's deps: the flag, the store, the sender seam and the tenant read. */
export function growthSmsDeps(): import("./deps").GrowthSmsDeps {
  return {
    live: GROWTH_SMS_ALERTS_LIVE,
    store: growthSmsStore(),
    seam: growthSmsSeam(),
    tenant: loadTenantInfo,
    leadCaptureLive: LEAD_CAPTURE_LIVE,
  };
}
