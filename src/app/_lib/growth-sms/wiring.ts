import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { memoryGrowthSms, type GrowthSmsStore } from "@/lib/providers/db/growth-sms";
import { postgresGrowthSmsStore } from "@/lib/providers/db/growth-sms-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { smsStore } from "@/app/_lib/sms/wiring";
import { LEAD_CAPTURE_LIVE } from "@/app/control/_components/launch-flags";
import { GROWTH_SMS_ALERTS_LIVE } from "./flag";
import { twilioGrowthSmsSeam, unwiredGrowthSmsSeam, type GrowthSmsSeam } from "./seam";

/**
 * Issue #68: the store and the sender seam for this process. The store is
 * `postgresGrowthSmsStore` when the backend is postgres and the `Db` in hand
 * is the shared adapter; otherwise (files mode, fakes, tests, a misconfigured
 * backend) one in-memory store for the process. Migration 0052 is NOT
 * APPLIED, so the postgres store cannot work against the live database yet;
 * nothing reaches it while GROWTH_SMS_ALERTS_LIVE is false, and the flag must
 * not turn on before 0052 is approved and applied. The sender is
 * `unwiredGrowthSmsSeam()` unless the flag is true: no text leaves.
 */

export interface TenantInfo {
  readonly plan: Pick<SubscriptionRecord, "state" | "tier">;
  /** business_facts display name. */
  readonly businessName: string;
  readonly timeZone: string;
}

let memory: GrowthSmsStore | null = null;
let storeOverride: GrowthSmsStore | null = null;
let seamOverride: GrowthSmsSeam | null = null;

/** The postgres store, or null outside postgres mode or without the shared adapter. Never throws. */
function appPostgresStore(): GrowthSmsStore | null {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresGrowthSmsStore(helpers) : null;
  } catch {
    return null;
  }
}

export function growthSmsStore(): GrowthSmsStore {
  return storeOverride ?? appPostgresStore() ?? (memory ??= memoryGrowthSms());
}

/**
 * The real CustomerReady-campaign sender, only when GROWTH_SMS_ALERTS_LIVE is
 * true; with the flag false this is `unwiredGrowthSmsSeam()` and builds no
 * Twilio client. `live` is a parameter so a test can prove both branches.
 */
export function resolveGrowthSmsSeam(live: boolean): GrowthSmsSeam {
  return live ? twilioGrowthSmsSeam() : unwiredGrowthSmsSeam();
}

export function growthSmsSeam(): GrowthSmsSeam {
  return seamOverride ?? resolveGrowthSmsSeam(GROWTH_SMS_ALERTS_LIVE);
}

export async function loadTenantInfo(slug: string): Promise<TenantInfo | null> {
  const [plan, prospect] = await Promise.all([loadSubscription(slug), loadProspect(slug)]);
  if (!prospect) return null;
  return { plan, businessName: prospect.facts.displayName, timeZone: ownerTimeZone(prospect.facts.region) };
}

/** Test hooks. Null restores the real one. */
export function setGrowthSmsStoreForTests(store: GrowthSmsStore | null): void {
  storeOverride = store;
  memory = null;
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
    unsavedStops: smsStore(),
  };
}
