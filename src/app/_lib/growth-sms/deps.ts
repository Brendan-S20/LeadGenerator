import type { GrowthSmsStore } from "@/lib/providers/db/growth-sms";
import type { SmsStore } from "@/lib/providers/db/sms";
import type { GrowthSmsSeam } from "./seam";
import type { TenantInfo } from "./wiring";

/** What every #68 function is given. Tests pass fakes; the routes pass `./wiring`. */
export interface GrowthSmsDeps {
  /** GROWTH_SMS_ALERTS_LIVE. */
  readonly live: boolean;
  readonly store: GrowthSmsStore;
  readonly seam: GrowthSmsSeam;
  readonly tenant: (slug: string) => Promise<TenantInfo | null>;
  /** LEAD_CAPTURE_LIVE, for the form trigger. */
  readonly leadCaptureLive?: boolean;
  /** Where a STOP that could not be saved is recorded (`./unsaved-stop`). */
  readonly unsavedStops?: Pick<SmsStore, "appendConsent" | "consentEvents">;
  readonly now?: () => Date;
}

export const nowOf = (deps: Pick<GrowthSmsDeps, "now">): Date => (deps.now ?? (() => new Date()))();
