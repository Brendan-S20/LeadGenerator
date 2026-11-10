import type { GrowthSmsStore } from "@/lib/providers/db/growth-sms";
import type { TelephonyProvider } from "@/lib/providers/telephony";
import type { GrowthSmsSeam } from "./seam";
import type { TenantInfo } from "./wiring";

/** What every #68 function is given. Tests pass fakes; the routes pass `./wiring`. */
export interface GrowthSmsDeps {
  /** GROWTH_SMS_ALERTS_LIVE. */
  readonly live: boolean;
  readonly store: GrowthSmsStore;
  readonly seam: GrowthSmsSeam;
  readonly tenant: (slug: string) => Promise<TenantInfo | null>;
  /** Line type lookup before a reply. */
  readonly telephony?: TelephonyProvider;
  /** LEAD_CAPTURE_LIVE, for the form trigger. */
  readonly leadCaptureLive?: boolean;
  readonly now?: () => Date;
}

export const nowOf = (deps: Pick<GrowthSmsDeps, "now">): Date => (deps.now ?? (() => new Date()))();
